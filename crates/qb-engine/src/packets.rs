//! Who has heard which packet, and what to do when somebody would hear one twice.

use std::collections::BTreeMap;

use crate::model::*;

/// A game about to use a packet that one of its teams has already heard.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Clash {
    pub game: GameId,
    pub round: u32,
    pub packet: String,
    /// The teams that heard it, and in which round.
    pub heard: Vec<(TeamId, u32)>,
}

impl Tournament {
    /// What a round's packet is called, when nobody has said.
    pub fn packet_name(&self, round: u32) -> String {
        self.packet(round).map_or_else(|| format!("Packet {round}"), str::to_string)
    }

    /// What this game's round reads, in its division.
    pub fn round_packet(&self, game: &Game) -> Option<&str> {
        named(self.packets_of(self.division_of(game)), game.round)
    }

    /// The packet the director gave this game, or else its round's, if either has a name.
    pub fn packet_for(&self, game: &Game) -> Option<&str> {
        self.read.get(&game.id).and_then(|r| r.packet.as_deref()).or_else(|| self.round_packet(game))
    }

    fn packet_read(&self, game: &Game) -> String {
        self.packet_for(game).map_or_else(|| format!("Packet {}", game.round), str::to_string)
    }

    /// Every packet each team has heard any of, with the round and the game it was in.
    pub fn heard(&self) -> BTreeMap<TeamId, Vec<(String, u32, GameId)>> {
        let mut out: BTreeMap<TeamId, Vec<(String, u32, GameId)>> = BTreeMap::new();
        for g in &self.games {
            let result = self.results.get(&g.id).or_else(|| self.held.iter().find(|h| h.game == g.id).map(|h| &h.result));
            let reading = self.read.get(&g.id);
            let mut packets: Vec<String> = reading.map(|r| r.also.clone()).unwrap_or_default();
            if self.begun.contains_key(&g.id) || result.is_some_and(|r| r.outcome == Outcome::Played) {
                packets.push(self.packet_read(g));
            }
            for team in self.sides(g).into_iter().flatten() {
                out.entry(team).or_default().extend(packets.iter().map(|p| (p.clone(), g.round, g.id)));
            }
        }
        out
    }

    /// The teams in this game that have already heard this packet somewhere else.
    pub fn heard_before(&self, game: &Game, packet: &str) -> Vec<(TeamId, u32)> {
        let heard = self.heard();
        let teams = self.sides(game).into_iter().flatten();
        let before = |id: TeamId| {
            let list = heard.get(&id)?;
            list.iter().find(|(p, _, g)| *g != game.id && p.eq_ignore_ascii_case(packet)).map(|(_, round, _)| (id, *round))
        };
        teams.filter_map(before).collect()
    }

    /// Games still to play whose packet somebody in them has heard.
    pub fn clashes(&self) -> Vec<Clash> {
        let named = |g: &Game| self.packets_of(self.division_of(g)).iter().any(|p| !p.is_empty());
        self.games
            .iter()
            .filter(|g| !self.is_settled(g) && !self.begun.contains_key(&g.id) && !self.held.iter().any(|h| h.game == g.id))
            // Until packets have names, nobody can say which one a tiebreaker uses.
            .filter(|g| !self.read.get(&g.id).is_some_and(|r| r.agreed) && (named(g) || !g.tiebreaker || self.read.contains_key(&g.id)))
            .filter_map(|g| {
                let packet = self.packet_read(g);
                let heard = self.heard_before(g, &packet);
                (!heard.is_empty()).then_some(Clash { game: g.id, round: g.round, packet, heard })
            })
            .collect()
    }

    /// Spare packets that nobody in this game has heard, or is going to.
    pub fn spares_for(&self, game: &Game) -> Vec<String> {
        let sides = self.sides(game).unwrap_or_default();
        let coming: Vec<String> = self
            .games
            .iter()
            .filter(|g| g.id != game.id && self.sides(g).is_some_and(|s| s.iter().any(|x| sides.contains(x))))
            .map(|g| self.packet_read(g))
            .collect();
        let free = |p: &&String| self.heard_before(game, p).is_empty() && !coming.iter().any(|c| c.eq_ignore_ascii_case(p));
        self.spare_packets.iter().filter(free).cloned().collect()
    }
}
