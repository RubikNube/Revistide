use serde::{Deserialize, Serialize};
pub const DAY: i64 = 86_400_000;
pub const INTERVALS: [i64; 7] = [1, 3, 7, 14, 30, 30, 30];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Review {
    Correction { streak: u8 },
    Review { stage: usize, due_at: i64 },
}

/// The caller supplies authoritative server time; no wall clock is read here.
pub fn advance(previous: Option<Review>, correct: bool, now: i64) -> Option<Review> {
    if !correct {
        return Some(Review::Correction { streak: 0 });
    }
    match previous {
        None => None,
        Some(Review::Correction { streak: 0 }) => Some(Review::Correction { streak: 1 }),
        Some(Review::Correction { .. }) => Some(Review::Review {
            stage: 0,
            due_at: now + DAY,
        }),
        Some(Review::Review { stage, due_at }) if due_at > now => {
            Some(Review::Review { stage, due_at })
        }
        Some(Review::Review { stage, .. }) if stage + 1 == INTERVALS.len() => None,
        Some(Review::Review { stage, .. }) => Some(Review::Review {
            stage: stage + 1,
            due_at: now + INTERVALS[stage + 1] * DAY,
        }),
    }
}

impl Review {
    pub fn priority(&self, now: i64) -> Option<(u8, i64)> {
        match self {
            Self::Correction { streak } => Some((*streak, 0)),
            Self::Review { due_at, .. } if *due_at <= now => Some((2, *due_at)),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn full_cycle_and_actual_answer_time() {
        assert_eq!(advance(None, true, 0), None);
        let mut state = advance(None, false, 0);
        state = advance(state, true, 100);
        assert_eq!(state, Some(Review::Correction { streak: 1 }));
        state = advance(state, true, 200);
        let mut now = 200;
        for (stage, interval) in INTERVALS.iter().enumerate() {
            let due = now + interval * DAY;
            assert_eq!(state, Some(Review::Review { stage, due_at: due }));
            assert_eq!(advance(state.clone(), true, due - 1), state);
            now = due + 1234; // Late answers use actual answer time.
            state = advance(state, true, now);
        }
        assert_eq!(state, None);
    }
    #[test]
    fn every_failure_restarts_correction() {
        for state in [
            None,
            Some(Review::Correction { streak: 1 }),
            Some(Review::Review {
                stage: 6,
                due_at: DAY,
            }),
        ] {
            assert_eq!(
                advance(state, false, 50),
                Some(Review::Correction { streak: 0 })
            );
        }
    }
    #[test]
    fn priority_excludes_future_and_orders_corrections() {
        assert_eq!(
            Review::Review {
                stage: 0,
                due_at: 20
            }
            .priority(19),
            None
        );
        assert!(
            Review::Correction { streak: 1 }.priority(20)
                < Review::Review {
                    stage: 0,
                    due_at: 20
                }
                .priority(20)
        );
    }
}
