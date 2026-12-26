//! Matches the path of a folder or a file against a glob of a manifest, of a setting or of the code.

use crate::package_manifests::read_budget::{ReadBudget, TEXT_BYTES_OF_STEP};

/// Limits the bytes of a glob. No path is longer.
const MAXIMUM_GLOB_BYTES: usize = 4096;

/// Lists the characters that end the fixed start of a glob.
const GLOB_SIGNS: [char; 4] = ['*', '?', '{', '}'];

/// Holds one step of a glob.
#[derive(Clone, Copy, Debug)]
enum GlobStep {
    /// Reads one character.
    Character(char),
    /// Reads one character of a name, as `?` does.
    NameCharacter,
    /// Reads any characters of one name, as `*` does.
    AnyName,
    /// Reads any characters of a path, as `**` does.
    AnyPath,
    /// Goes on with the next step or with the one of the index.
    Choice(usize),
    /// Goes on with the step of the index.
    Jump(usize),
}

/// Holds a glob as the steps that read a path. No step goes back, so the glob reads a path once.
#[derive(Clone, Debug)]
pub struct GlobPattern {
    /// Holds the text before the first wildcard. Most paths have another start.
    literal_start: String,
    /// Lists the steps after this text.
    glob_steps: Vec<GlobStep>,
}

/// Holds a choice such as `{apps,libs}` until its end.
#[derive(Debug)]
struct OpenChoice {
    /// Holds the index of the step before the current part.
    start_index: usize,
    /// Lists the indexes of the steps after the earlier parts.
    choice_end_indexes: Vec<usize>,
}

/// Compiles a glob to a pattern for a whole path or returns nothing for a glob that the source reader does not support.
pub fn compile_glob(glob_text: &str) -> Option<GlobPattern> {
    let glob_text = glob_text.trim_start_matches("./").trim_end_matches('/');
    if glob_text.len() > MAXIMUM_GLOB_BYTES {
        return None;
    }

    // turn the text after the fixed start into steps
    let (literal_start, mut unread_text) = glob_text.split_at(glob_text.find(GLOB_SIGNS).unwrap_or(glob_text.len()));
    let mut glob_steps = Vec::new();
    let mut open_choices: Vec<OpenChoice> = Vec::new();
    while let Some(character) = unread_text.chars().next() {
        let step_count = glob_steps.len();

        // a folder wildcard also matches no folder at all
        if let Some(after_wildcard) = unread_text.strip_prefix("**/") {
            glob_steps.extend([
                GlobStep::Choice(step_count + 3),
                GlobStep::AnyPath,
                GlobStep::Character('/'),
            ]);
            unread_text = after_wildcard;
            continue;
        }

        // any other folder wildcard matches every character, a slash included
        if let Some(after_wildcard) = unread_text.strip_prefix("**") {
            glob_steps.push(GlobStep::AnyPath);
            unread_text = after_wildcard;
            continue;
        }

        // add the step of a wildcard, a choice or a literal character
        match (character, open_choices.last_mut()) {
            ('*', _) => glob_steps.push(GlobStep::AnyName),
            ('?', _) => glob_steps.push(GlobStep::NameCharacter),
            ('{', _) => {
                glob_steps.push(GlobStep::Choice(step_count));
                open_choices.push(OpenChoice {
                    start_index: step_count,
                    choice_end_indexes: Vec::new(),
                });
            }

            // end a part of a choice and start the next one
            (',', Some(open_choice)) => {
                glob_steps.extend([GlobStep::Jump(step_count), GlobStep::Choice(step_count)]);
                glob_steps[open_choice.start_index] = GlobStep::Choice(step_count + 1);
                open_choice.start_index = step_count + 1;
                open_choice.choice_end_indexes.push(step_count);
            }

            // let each part go on after the choice
            ('}', _) => {
                let open_choice = open_choices.pop()?;
                glob_steps[open_choice.start_index] = GlobStep::Jump(open_choice.start_index + 1);
                for choice_end_index in open_choice.choice_end_indexes {
                    glob_steps[choice_end_index] = GlobStep::Jump(step_count);
                }
            }
            _ => glob_steps.push(GlobStep::Character(character)),
        }
        unread_text = &unread_text[character.len_utf8()..];
    }

    // refuse a choice with no end
    open_choices.is_empty().then(|| GlobPattern {
        literal_start: literal_start.to_owned(),
        glob_steps,
    })
}

impl GlobPattern {
    /// Says whether the glob matches a whole path. Matches nothing once the budget is used up.
    pub fn is_match(&self, whole_path: &str, read_budget: &mut ReadBudget) -> bool {
        let mut last_matched_length = None;
        self.read_path(whole_path, read_budget, |matched_length| {
            last_matched_length = Some(matched_length)
        });
        last_matched_length == Some(whole_path.len())
    }

    /// Returns the length of each path that the glob matches, for the folder and every folder above it. The shortest
    /// path comes first.
    pub fn list_folder_lengths(&self, folder_path: &str, read_budget: &mut ReadBudget) -> Vec<usize> {
        let mut folder_lengths = Vec::new();
        self.read_path(folder_path, read_budget, |matched_length| {
            let remaining_path = &folder_path[matched_length..];
            if matched_length == 0 || remaining_path.is_empty() || remaining_path.starts_with('/') {
                folder_lengths.push(matched_length);
            }
        });

        folder_lengths
    }

    /// Reads a path from its start. Gives the caller each length at which the glob can end.
    fn read_path(&self, whole_path: &str, read_budget: &mut ReadBudget, mut add_matched_length: impl FnMut(usize)) {
        let remaining_path = whole_path.strip_prefix(self.literal_start.as_str());
        let has_steps_left = read_budget.spend_steps(1);
        let Some(remaining_path) = remaining_path.filter(|_| has_steps_left) else {
            return;
        };

        // start with the first step. the last mark stands for the end of the glob
        let step_count = self.glob_steps.len();
        let mut reached_steps = vec![false; step_count + 1];
        let mut next_reached_steps = reached_steps.clone();
        reached_steps[0] = true;
        self.reach_free_steps(&mut reached_steps);

        // read one character after another until no step is open
        let mut read_byte_count = 0;
        for path_character in remaining_path.chars() {
            if reached_steps[step_count] {
                add_matched_length(self.literal_start.len() + read_byte_count);
            }
            if !reached_steps.contains(&true) {
                break;
            }

            // open the steps after this character
            next_reached_steps.fill(false);
            self.read_character(path_character, &reached_steps, &mut next_reached_steps);
            self.reach_free_steps(&mut next_reached_steps);
            std::mem::swap(&mut reached_steps, &mut next_reached_steps);
            read_byte_count += path_character.len_utf8();
        }

        // end with the whole path, and count the work
        if reached_steps[step_count] && read_byte_count == remaining_path.len() {
            add_matched_length(whole_path.len());
        }
        read_budget.spend_steps(read_byte_count * step_count / TEXT_BYTES_OF_STEP);
    }

    /// Lets each open step read a character, and opens the steps that can read the next one.
    fn read_character(&self, path_character: char, reached_steps: &[bool], next_reached_steps: &mut [bool]) {
        for (step_index, glob_step) in self.glob_steps.iter().enumerate() {
            let next_index = match glob_step {
                GlobStep::Character(glob_character) if *glob_character == path_character => step_index + 1,
                GlobStep::NameCharacter if path_character != '/' => step_index + 1,
                GlobStep::AnyName if path_character != '/' => step_index,
                GlobStep::AnyPath => step_index,
                _ => continue,
            };
            next_reached_steps[next_index] |= reached_steps[step_index];
        }
    }

    /// Opens the steps after an open one that reads nothing, and after a wildcard, which can match nothing.
    fn reach_free_steps(&self, reached_steps: &mut [bool]) {
        for (step_index, glob_step) in self.glob_steps.iter().enumerate() {
            if !reached_steps[step_index] {
                continue;
            }
            match glob_step {
                GlobStep::AnyName | GlobStep::AnyPath => reached_steps[step_index + 1] = true,
                GlobStep::Jump(next_index) => reached_steps[*next_index] = true,
                GlobStep::Character(_) | GlobStep::NameCharacter => {}

                // go both ways
                GlobStep::Choice(other_step_index) => {
                    reached_steps[step_index + 1] = true;
                    reached_steps[*other_step_index] = true;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Says whether a glob matches a path.
    fn is_match(glob_text: &str, whole_path: &str) -> bool {
        compile_glob(glob_text)
            .unwrap()
            .is_match(whole_path, &mut ReadBudget::new(1_000_000))
    }

    #[test]
    fn matches_whole_folders() {
        for (glob_text, folder_path, matches_folder) in [
            ("packages/*", "packages/ui", true),
            ("packages/*", "packages/ui/icons", false),
            ("./packages/**", "packages/ui/icons", true),
            ("**/fixtures/**", "fixtures/shop", true),
            ("**/fixtures/**", "old-fixtures/shop", false),
            ("**/fixtures/*", "a/b/fixtures/shop", true),
            ("{apps,libs}/*", "libs/ui", true),
            ("{apps,libs}/*", "tools/ui", false),
            ("{apps/{web,api},libs}/v?", "apps/api/v1", true),
            ("{apps/{web,api},libs}/v?", "libs/v1", true),
            ("{apps/{web,api},libs}/v?", "apps/v1", false),
            ("lib/{a,}b", "lib/b", true),
            ("lib/a,b", "lib/a,b", true),
            ("packages/ui", "packages/ui-kit", false),
            ("packages/ui/", "packages/ui", true),
            ("pack.ges/*", "packages/ui", false),
            ("caf?/*", "café/menu", true),
            ("", "packages", false),
        ] {
            assert_eq!(
                is_match(glob_text, folder_path),
                matches_folder,
                "{glob_text} {folder_path}"
            );
        }
    }

    #[test]
    fn lists_a_folder_with_the_ones_above_it() {
        for (glob_text, folder_lengths) in [
            ("app/*", vec![10]),
            ("app/models", vec![10]),
            ("app/**", vec![10, 15]),
            ("app/**/shop", vec![15]),
            ("**", vec![0, 3, 10, 15]),
            ("", vec![0]),
            ("app/mod", vec![]),
        ] {
            let glob_pattern = compile_glob(glob_text).unwrap();
            let found_lengths = glob_pattern.list_folder_lengths("app/models/shop", &mut ReadBudget::new(1_000));
            assert_eq!(found_lengths, folder_lengths, "{glob_text}");
        }
    }

    #[test]
    fn refuses_an_open_choice_and_a_long_glob() {
        assert!(compile_glob("{apps/*").is_none());
        assert!(compile_glob("apps}/*").is_none());
        assert!(compile_glob(&"a".repeat(MAXIMUM_GLOB_BYTES + 1)).is_none());
    }

    #[test]
    fn stops_once_the_budget_is_used_up() {
        let glob_pattern = compile_glob("**/*a??????????????z").unwrap();
        let long_path = "ab".repeat(2_000);
        let mut read_budget = ReadBudget::new(10_000);

        // one path takes about 1,300 steps
        for _ in 0..8 {
            assert!(!read_budget.is_used_up());
            glob_pattern.is_match(&long_path, &mut read_budget);
        }
        assert!(read_budget.is_used_up());
        assert!(!glob_pattern.is_match("az", &mut read_budget));
    }
}
