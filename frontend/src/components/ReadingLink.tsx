export function ReadingLink({ url }: { url?: string }) {
  if (!url || !/^https:\/\/(?:[a-z0-9-]+\.)*wikipedia\.org\//i.test(url))
    return null;
  return (
    <a
      className="reading-link"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      Auf Wikipedia weiterlesen
    </a>
  );
}
