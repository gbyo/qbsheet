//! Reading a pasted list of teams.

use crate::model::Player;

/// One team per line. Blank lines, numbering ("3. ") and bullets are ignored, and tabs or commas after
/// the name start a list of players.
pub fn parse_teams(text: &str) -> Vec<(String, Vec<Player>)> {
    let mut teams: Vec<(String, Vec<Player>)> = vec![];
    for line in text.lines() {
        let mut parts = line.split(['\t', ',']).map(clean).filter(|p| !p.is_empty());
        let Some(name) = parts.next().map(|p| strip_marker(&p).to_string()).filter(|n| !n.is_empty()) else { continue };
        let mut players: Vec<Player> = vec![];
        for part in parts {
            // A spreadsheet often has the grade in a cell of its own, after the player.
            match players.last_mut() {
                Some(last) if last.grade.is_empty() && part.len() <= 4 && part.starts_with(|c: char| c.is_ascii_digit()) => last.grade = part,
                _ => players.push(parse_player(&part)),
            }
        }
        // A spreadsheet with a line for each player says the team's name every time.
        match teams.last_mut() {
            Some((same, already)) if *same == name && !players.is_empty() => already.extend(players),
            _ => teams.push((name, players)),
        }
    }
    teams
}

/// "Ana Ruiz (11)" is Ana Ruiz in grade 11.
pub fn parse_player(text: &str) -> Player {
    let text = clean(text);
    if let Some((name, grade)) = text.strip_suffix(')').and_then(|t| t.rsplit_once('(')) {
        if !name.trim().is_empty() && (1..=20).contains(&grade.trim().len()) {
            return Player { name: name.trim().into(), grade: grade.trim().into(), tags: vec![] };
        }
    }
    Player::named(text)
}

fn clean(part: &str) -> String {
    part.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn strip_marker(name: &str) -> &str {
    let bare = name.trim_start_matches(['-', '*', '•', '–']).trim_start();
    let digits = bare.len() - bare.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    if digits > 0 && digits <= 3 {
        if let Some(rest) = bare[digits..].strip_prefix(['.', ')']) {
            return rest.trim_start();
        }
    }
    bare
}

/// "Greenwood B" belongs to Greenwood. A single letter, a number or a Roman numeral marks a second team.
pub fn school_of(name: &str) -> String {
    let Some((head, tail)) = name.rsplit_once(' ') else { return name.to_string() };
    let letter = tail.len() == 1 && tail.chars().all(|c| c.is_ascii_uppercase());
    let number = !tail.is_empty() && tail.len() <= 2 && tail.chars().all(|c| c.is_ascii_digit());
    let roman = matches!(tail, "II" | "III" | "IV" | "VI" | "VII");
    if letter || number || roman { head.to_string() } else { name.to_string() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_spreadsheet_with_a_line_for_each_player() {
        let teams = parse_teams("Dixie\tAna Ruiz\t11\nDixie\tBo Chen\t12th\nEmerald\tCy Day (9)");
        let read: Vec<(&str, Vec<(&str, &str)>)> =
            teams.iter().map(|(t, p)| (t.as_str(), p.iter().map(|p| (p.name.as_str(), p.grade.as_str())).collect())).collect();
        assert_eq!(read, [("Dixie", vec![("Ana Ruiz", "11"), ("Bo Chen", "12th")]), ("Emerald", vec![("Cy Day", "9")])]);
    }

    #[test]
    fn reads_what_people_actually_paste() {
        let got = parse_teams("1. Greenwood A\n2) Greenwood B\n\n • Riverton\tAna Ruiz\tBo Chen (11)\nSt.  Mark's, Cy, Di\n");
        let names: Vec<_> = got.iter().map(|t| t.0.as_str()).collect();
        assert_eq!(names, ["Greenwood A", "Greenwood B", "Riverton", "St. Mark's"]);
        assert_eq!(got[2].1, [Player::named("Ana Ruiz"), Player { grade: "11".into(), ..Player::named("Bo Chen") }]);
        assert_eq!(got[3].1, [Player::named("Cy"), Player::named("Di")]);
    }

    #[test]
    fn groups_teams_by_school() {
        assert_eq!(school_of("Greenwood B"), "Greenwood");
        assert_eq!(school_of("PS 118 2"), "PS 118");
        assert_eq!(school_of("Riverton"), "Riverton");
        assert_eq!(school_of("Thomas Jefferson"), "Thomas Jefferson");
    }

    #[test]
    fn keeps_school_names_that_start_with_a_number() {
        assert_eq!(parse_teams("118th Street Prep")[0].0, "118th Street Prep");
    }
}
