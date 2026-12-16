#!/usr/bin/env bash
set -euo pipefail

fail() {
    printf 'Revistide: %s\n' "$*" >&2
    exit 1
}

if [[ ${1-} != --install ]]; then
    [[ $# == 0 && $EUID != 0 ]] || fail 'Run this script as the deployment user without arguments.'
    cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
    commit=$(git rev-parse --verify HEAD)
    host=$(rustc -vV | sed -n 's/^host: //p')
    [[ -n $host ]] || fail 'Could not determine the native Rust target.'
    sudo -v
    cargo build --release --locked --target-dir target --target "$host" --bin revistide-server
    exec sudo -- /bin/bash "$PWD/deploy/update.sh" --install \
        "$PWD/target/$host/release/revistide-server" "$commit"
fi

[[ $# == 3 && $EUID == 0 ]] || fail 'The install step requires sudo.'
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077

candidate=$2
commit=$3
service=revistide.service
binary=/opt/revistide/revistide-server
environment_file=/etc/revistide.env
backup_root=/var/backups/revistide

for command in curl flock sqlite3 systemctl systemd-run; do
    command -v "$command" >/dev/null || fail "Missing command: $command"
done
[[ -f $candidate && -x $candidate ]] || fail 'The build did not produce an executable.'
[[ -f $binary && -x $binary && ! -L $binary ]] || fail "Expected an installed binary at $binary."

install -d -m 700 -- "$backup_root"
exec 9>"$backup_root/.update.lock"
flock -n 9 || fail 'Another Revistide installation is in progress.'

systemctl is-active --quiet "$service" || fail "$service must be running before updating."
pid=$(systemctl show --property=MainPID --value "$service")
[[ $pid =~ ^[1-9][0-9]*$ && $(readlink -- "/proc/$pid/exe") == "$binary" ]] ||
    fail "$service is not running the expected binary."
[[ $(systemctl show --property=NeedDaemonReload --value "$service") == no ]] ||
    fail 'Reload the systemd unit and verify the service before updating.'
[[ $(systemctl show --property=EnvironmentFiles --value "$service") == "$environment_file (ignore_errors=no)" ]] ||
    fail "Expected $service to use $environment_file as its only environment file."

database_url=
listen=
while IFS= read -r -d '' entry; do
    case $entry in
        DATABASE_URL=*) database_url=${entry#*=} ;;
        REVISTIDE_LISTEN=*) listen=${entry#*=} ;;
    esac
done < "/proc/$pid/environ"

[[ $database_url == sqlite:///* && $database_url != *['?%'$'\n\r']* ]] ||
    fail 'DATABASE_URL must be an absolute sqlite:/// file URL without escapes or query options.'
database=${database_url#sqlite://}
[[ -f $database ]] || fail "The configured SQLite file does not exist: $database"
loopback='^(127(\.[0-9]{1,3}){3}|\[::1\]):([0-9]{1,5})$'
[[ $listen =~ $loopback ]] && (( 10#${BASH_REMATCH[3]} > 0 && 10#${BASH_REMATCH[3]} <= 65535 )) ||
    fail 'REVISTIDE_LISTEN must use a 127.x.x.x or [::1] address and a nonzero port.'

# Let systemd parse the on-disk file, then compare only the database and listener.
expected=$(printf '%s\0%s\0' "$database_url" "$listen" | sha256sum)
environment_digest=$(sha256sum < "$environment_file")
configured=$(systemd-run --quiet --collect --wait --pipe --uid=revistide \
    --property="EnvironmentFile=$environment_file" -- \
    /usr/bin/printenv --null DATABASE_URL REVISTIDE_LISTEN | sha256sum) ||
    fail "Could not read the deployment settings from $environment_file."
[[ $configured == "$expected" && $(sha256sum < "$environment_file") == "$environment_digest" ]] ||
    fail 'The database or listen settings changed. Restart and verify the existing service before updating.'

http_status_is() {
    local response
    response=$(curl --disable --noproxy '*' --globoff --silent --max-time 2 \
        --output /dev/null --write-out '%{http_code}' "http://$listen$1") &&
        [[ $response == "$2" ]]
}

http_status_is /api/health 200 && http_status_is /api/v1/collections 401 ||
    fail 'The running service failed the loopback health or authentication check.'
[[ $(systemctl show --property=MainPID --value "$service") == "$pid" ]] ||
    fail 'The service restarted during preflight. Run the update again.'

phase=staging
staged=
backup=
swapped=0
cleanup() {
    local status=$?
    if (( status != 0 )); then
        case $phase in
            stopped)
                if (( swapped )) &&
                    ! { install -m 755 -- "$backup/revistide-server" "$staged" &&
                        mv -fT -- "$staged" "$binary"; }; then
                    printf 'Could not reinstall the previous binary. Use the recovery instructions.\n' >&2
                elif [[ $(sha256sum < "$environment_file") != "$environment_digest" ]]; then
                    printf 'The environment file changed. Check it before restarting the service.\n' >&2
                elif ! systemctl start "$service"; then
                    printf 'Could not restart the previous service.\n' >&2
                fi
                ;;
            launched)
                systemctl stop "$service" ||
                    printf 'Could not stop the failed release. Check the service now.\n' >&2
                printf 'Use the recovery instructions to restore the previous binary and database together.\n' >&2
                ;;
        esac
        if [[ $phase != staging ]]; then
            [[ -z $backup ]] || printf 'Recovery directory: %s\n' "$backup" >&2
            printf 'Logs: sudo journalctl -u %s -n 100\n' "$service" >&2
        fi
    fi
    [[ -z $staged ]] || rm -f -- "$staged"
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

staged=$(mktemp "${binary}.new.XXXXXXXX")
install -m 755 -- "$candidate" "$staged"
backup=$(mktemp -d "$backup_root/$(date -u +%Y%m%dT%H%M%SZ).XXXXXXXX")
install -m 755 -- "$binary" "$backup/revistide-server"

phase=stopped
systemctl stop "$service"
# Open the stopped database read-write so SQLite cleans up its WAL sidecars on close.
(
    cd -- "$backup" &&
    [[ -s $database ]] &&
    sqlite3 -batch -bail "$database" '.backup database.sqlite' &&
    [[ -s database.sqlite ]] &&
    [[ $(sqlite3 -batch -bail database.sqlite 'PRAGMA integrity_check;') == ok ]]
) || fail 'Could not create and verify the database backup.'
printf '%s\n' "$database" > "$backup/database-path"
[[ $(sha256sum < "$environment_file") == "$environment_digest" ]] ||
    fail 'The environment file changed during the update.'

swapped=1
mv -fT -- "$staged" "$binary"
phase=launched
deadline=$((SECONDS + 60))
systemctl start --no-block "$service"
while (( SECONDS < deadline )); do
    if systemctl is-active --quiet "$service" &&
        http_status_is /api/health 200 && http_status_is /api/v1/collections 401; then
        phase=done
        printf 'Deployed %s\nRecovery directory: %s\n' "$commit" "$backup"
        exit 0
    fi
    sleep 1
done
fail 'The updated service did not pass the health and authentication checks.'
