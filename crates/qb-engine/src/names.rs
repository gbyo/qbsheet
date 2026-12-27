//! Reading a pasted list of teams.

/// One team per line. Blank lines, numbering ("3. ") and bullets are ignored, and tabs or commas after
/// the name start a list of players.
pub fn parse_teams(text: &str) -> Vec<(String, Vec<String>)> {
    text.lines()
        .filter_map(|line| {
            let mut parts = line.split(['\t', ',']).map(clean).filter(|p| !p.is_empty());
            let name = strip_marker(&parts.next()?).to_string();
            (!name.is_empty()).then(|| (name, parts.collect()))
        })
        .collect()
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
    fn reads_what_people_actually_paste() {
        let got = parse_teams("1. Greenwood A\n2) Greenwood B\n\n • Riverton\tAna Ruiz\tBo Chen\nSt.  Mark's, Cy, Di\n");
        let names: Vec<_> = got.iter().map(|t| t.0.as_str()).collect();
        assert_eq!(names, ["Greenwood A", "Greenwood B", "Riverton", "St. Mark's"]);
        assert_eq!(got[2].1, ["Ana Ruiz", "Bo Chen"]);
        assert_eq!(got[3].1, ["Cy", "Di"]);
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
