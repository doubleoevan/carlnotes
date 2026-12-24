//! Says whether a workflow or shell line replaces a running deployment.
//!
//! The source reader only compares words and never runs a line.

/// Names the tools that can replace a deployment.
const DEPLOYMENT_TOOLS: [&str; 5] = ["kubectl", "helm", "flyctl", "aws", "docker"];

/// Names the words that a command can stand behind.
const COMMAND_PREFIXES: [&str; 8] = ["env", "then", "do", "if", "elif", "else", "exec", "command"];

/// Names the `sudo` options that take a value.
const SUDO_VALUE_OPTIONS: [&str; 16] = [
    "-u",
    "-g",
    "-h",
    "-p",
    "-C",
    "-D",
    "-R",
    "-T",
    "--user",
    "--group",
    "--host",
    "--prompt",
    "--close-from",
    "--chdir",
    "--chroot",
    "--command-timeout",
];

/// Names the tool options that take no value.
const SWITCH_OPTIONS: [&str; 13] = [
    "--",
    "--compatibility",
    "--all-resources",
    "--warnings-as-errors",
    "--insecure-skip-tls-verify",
    "--disable-compression",
    "--match-server-version",
    "--debug",
    "--no-verify-ssl",
    "--no-sign-request",
    "--no-cli-pager",
    "--verbose",
    "--quiet",
];

/// Names the short options that can hold their value in the same word.
const ATTACHED_VALUE_OPTIONS: [&str; 3] = ["-n", "-f", "-p"];

/// Says whether a line holds a command that replaces a running deployment.
pub fn has_rollout_command(line: &str) -> bool {
    let lowercase_line = line.to_ascii_lowercase();
    if !DEPLOYMENT_TOOLS.iter().any(|tool| lowercase_line.contains(tool)) {
        return false;
    }

    // check each command of the line on its own
    split_commands(to_shell_text(line))
        .iter()
        .any(|command| is_rollout_command(command))
}

/// Unwraps the command of a workflow step so that the command reads as a shell line.
fn to_shell_text(line: &str) -> &str {
    // drop a YAML list item's dash
    let step_line = line.trim();
    let step_line = step_line
        .strip_prefix('-')
        .filter(|after_dash| after_dash.starts_with(char::is_whitespace))
        .map_or(step_line, str::trim_start);

    // take the text after the colon. a workflow step names its command after a colon
    let Some((step_name, step_text)) = step_line.split_once(':') else {
        return step_line;
    };
    let step_name = step_name.trim_end().to_ascii_lowercase();
    if !matches!(step_name.as_str(), "run" | "command" | "script") {
        return step_line;
    }

    // drop the quotes around the whole command. those quotes belong to YAML
    let step_text = step_text.trim_start();
    let unquoted_text = ['"', '\'']
        .iter()
        .find_map(|quote| step_text.strip_prefix(*quote)?.strip_suffix(*quote));
    unquoted_text.unwrap_or(step_text)
}

/// Splits a shell line into commands at its separators. A comment ends the line.
fn split_commands(shell_text: &str) -> Vec<Vec<String>> {
    let mut commands = vec![Vec::new()];
    let mut unread_text = shell_text;
    let mut unclosed_quotes = Vec::new();

    // start one command at a run of separators
    while let Some(first_character) = unread_text.chars().next() {
        let text_after_separator = unread_text.trim_start_matches([';', '&', '|']);
        if text_after_separator.len() < unread_text.len() {
            commands.push(Vec::new());
            unread_text = text_after_separator;
            continue;
        }

        // skip the spaces between words and stop at a comment
        if first_character.is_whitespace() {
            unread_text = unread_text.trim_start();
            continue;
        }
        if first_character == '#' {
            break;
        }

        // read a word. a word runs to the next space or separator outside quotes
        let (word, word_length) = read_word(unread_text, &mut unclosed_quotes);
        if let Some(command) = commands.last_mut() {
            command.push(word);
        }
        unread_text = &unread_text[word_length..];
    }
    commands
}

/// Reads a word without its quotes and returns the word's length in the line.
fn read_word(text: &str, unclosed_quotes: &mut Vec<char>) -> (String, usize) {
    let mut word = String::new();
    let mut position = 0;
    while let Some(character) = text[position..].chars().next() {
        if character.is_whitespace() || matches!(character, ';' | '&' | '|') {
            break;
        }

        // add a quoted part to the word
        if let Some(quoted_length) = find_quoted_length(&text[position..], character, unclosed_quotes) {
            word.push_str(&text[position + 1..position + quoted_length - 1]);
            position += quoted_length;
            continue;
        }

        // end the word before a quote that never closes. that quote is a word of its own
        let is_open_quote = matches!(character, '"' | '\'');
        if is_open_quote && position > 0 {
            break;
        }

        // add every other character to the word
        word.push(character);
        position += character.len_utf8();
        if is_open_quote {
            break;
        }
    }
    (word, position)
}

/// Measures a quoted text with its quotes. A quote that finds no closing quote is added to `unclosed_quotes`.
fn find_quoted_length(text: &str, quote: char, unclosed_quotes: &mut Vec<char>) -> Option<usize> {
    if !matches!(quote, '"' | '\'') || unclosed_quotes.contains(&quote) {
        return None;
    }

    // remember a quote that never closes. no later quote of that kind closes, so a line is searched once a kind
    let quoted_length = find_closing_quote(text, quote).map(|closing_index| closing_index + 2);
    if quoted_length.is_none() {
        unclosed_quotes.push(quote);
    }
    quoted_length
}

/// Finds a quoted text's closing quote, counted from the character after the opening quote.
fn find_closing_quote(text: &str, quote: char) -> Option<usize> {
    if quote == '\'' {
        return text[1..].find('\'');
    }

    // find the closing double quote. a backslash keeps the next character inside double quotes
    let mut is_escaped = false;
    text[1..].char_indices().find_map(|(index, character)| {
        let is_closing = character == '"' && !is_escaped;
        is_escaped = character == '\\' && !is_escaped;
        is_closing.then_some(index)
    })
}

/// Says whether one command replaces a running deployment.
fn is_rollout_command(command: &[String]) -> bool {
    let command: Vec<&str> = command.iter().map(String::as_str).collect();
    if command.iter().any(|word| is_dry_run(word)) {
        return false;
    }
    let Some((executable, tool_words)) = find_executable(&command) else {
        return false;
    };

    // read the verb and the action that the tool is called with
    let command_arguments = skip_options(tool_words);
    let verb = command_arguments.first().copied().unwrap_or_default();
    let action = command_arguments.get(1).copied().unwrap_or_default();

    // match the commands that replace a running version
    match (executable, verb, action) {
        ("kubectl", "apply" | "replace", _)
        | ("kubectl", "rollout", "restart" | "undo")
        | ("kubectl", "set", "image")
        | ("docker", "service", "update")
        | ("helm", "upgrade", _)
        | ("flyctl", "deploy", _)
        | ("aws", "ecs", "update-service") => true,
        ("docker", "compose", _) => is_compose_rollout(&command_arguments[1..]),
        ("docker-compose", _, _) => is_compose_rollout(command_arguments),
        _ => false,
    }
}

/// Says whether an option keeps a command from changing anything.
fn is_dry_run(word: &str) -> bool {
    word.strip_prefix("--dry-run").is_some_and(|flag_value| {
        flag_value.is_empty() || (flag_value.starts_with('=') && !matches!(flag_value, "=false" | "=none"))
    })
}

/// Finds the tool that a command names, after shell words, variables and `sudo`.
fn find_executable<'command, 'words>(
    command: &'command [&'words str],
) -> Option<(&'words str, &'command [&'words str])> {
    let mut word_index = 0;

    // skip a prefix or a variable before the tool
    while let Some(word) = command.get(word_index) {
        if COMMAND_PREFIXES.contains(word) || is_variable(word) {
            word_index += 1;
            continue;
        }
        if *word != "sudo" {
            return Some((word, &command[word_index + 1..]));
        }

        // skip the options of sudo with their values
        word_index += 1;
        while let Some(sudo_option) = command.get(word_index).filter(|option| option.starts_with('-')) {
            word_index += 1 + usize::from(SUDO_VALUE_OPTIONS.contains(sudo_option));
        }
    }
    None
}

/// Says whether a word sets a variable for the command behind it.
fn is_variable(word: &str) -> bool {
    word.split_once('=').is_some_and(|(name, _)| {
        name.starts_with(|character: char| character.is_ascii_alphabetic())
            && name
                .chars()
                .all(|character| character.is_ascii_alphanumeric() || character == '_')
    })
}

/// Skips the options before a tool's verb, with the value that each option takes.
fn skip_options<'command, 'words>(words: &'command [&'words str]) -> &'command [&'words str] {
    let mut word_index = 0;

    // skip each option with its value. most options take the next word
    while let Some(option) = words.get(word_index).filter(|option| option.starts_with('-')) {
        let has_attached_value = option.contains('=')
            || ATTACHED_VALUE_OPTIONS
                .iter()
                .any(|short_option| option.len() > 2 && option.starts_with(short_option));
        // skip the option and its value. a switch takes no value
        let takes_next_word = !has_attached_value && !SWITCH_OPTIONS.contains(option);
        word_index += 1 + usize::from(takes_next_word);
    }
    words.get(word_index..).unwrap_or_default()
}

/// Says whether a compose command replaces its running containers.
fn is_compose_rollout(words: &[&str]) -> bool {
    let command_arguments = skip_options(words);
    command_arguments.first() == Some(&"up") && command_arguments.contains(&"--force-recreate")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text_rules::text_patterns::TextPatterns;

    #[test]
    fn names_only_tools_that_the_deployment_word_finds() {
        // the release rule skips a file without a deployment word, so a new tool belongs in that pattern too
        let deployment_word = TextPatterns::load().unwrap().get("deploymentWord").unwrap();
        for deployment_tool in DEPLOYMENT_TOOLS {
            assert!(deployment_word.is_match(deployment_tool), "{deployment_tool}");
        }
    }

    #[test]
    fn finds_commands_that_replace_a_deployment() {
        for line in [
            "kubectl apply -f service.yml",
            "- run: kubectl -n orders rollout restart deployment/api",
            "run: \"helm upgrade api ./chart\"",
            "sudo -u deploy env REGION=eu flyctl deploy",
            "bun test && aws --region eu-west-1 ecs update-service --service api",
            "docker service update --image api:2 api",
            "docker compose -f compose.yml up -d --force-recreate",
            "docker-compose up --force-recreate",
            "if kubectl set image deployment/api api=api:2; then echo done; fi",
            "kubectl apply --dry-run=none -f service.yml",
        ] {
            assert!(has_rollout_command(line), "{line}");
        }
    }

    #[test]
    fn leaves_out_commands_that_change_nothing() {
        for line in [
            "kubectl get pods",
            "kubectl apply --dry-run=client -f service.yml",
            "echo \"kubectl apply -f service.yml\"",
            "echo kubectl apply",
            "# kubectl apply -f service.yml",
            "bun test # then kubectl apply",
            "docker compose up",
            "helm lint ./chart",
            "const tool = 'kubectl'",
            "",
        ] {
            assert!(!has_rollout_command(line), "{line}");
        }
    }

    #[test]
    fn survives_unbalanced_quotes() {
        for line in ["kubectl \"", "helm 'upgrade", "docker \"a\\\"", "aws '\"' \"'"] {
            assert!(!has_rollout_command(line), "{line}");
        }
    }

    #[test]
    fn reads_a_line_of_escaped_quotes_once() {
        // check that a long line of escaped quotes after an open quote is read once
        let line = format!("echo kubectl \"{}", "\\\"".repeat(200_000));
        assert!(!has_rollout_command(&line));

        // check that a later quote of the other kind closes
        assert!(has_rollout_command("kubectl \"get 'pods' && kubectl 'apply' -f a.yml"));
    }
}
