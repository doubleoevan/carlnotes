//! Counts the work and the memory that the manifests and the settings of a snapshot can take together. A limit for each
//! file alone leaves the sum of thousands of files open.

/// Counts the bytes of a text that take one step.
pub const TEXT_BYTES_OF_STEP: usize = 64;

/// Counts the steps that are left for a snapshot.
#[derive(Debug)]
pub struct ReadBudget {
    /// Counts the rows, the properties and the texts that can still be read.
    remaining_steps: usize,
}

impl ReadBudget {
    /// Starts with a number of steps.
    pub fn new(step_count: usize) -> Self {
        Self {
            remaining_steps: step_count,
        }
    }

    /// Takes work from the budget. Says no once nothing is left.
    pub fn spend_steps(&mut self, step_count: usize) -> bool {
        self.remaining_steps = self.remaining_steps.saturating_sub(step_count);
        self.remaining_steps > 0
    }

    /// Says whether nothing is left.
    pub fn is_used_up(&self) -> bool {
        self.remaining_steps == 0
    }

    /// Takes one more row or text from the budget. A long one takes more. Says no once nothing is left.
    pub fn spend_text(&mut self, text_bytes: usize) -> bool {
        self.spend_steps(1 + text_bytes / TEXT_BYTES_OF_STEP)
    }
}
