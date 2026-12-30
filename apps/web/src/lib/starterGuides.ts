export type MatchupVerdict = "FAVORED" | "EVEN" | "UNFAVORED";

export interface StarterMatchupNote {
  opponentId: string;
  verdict: MatchupVerdict;
  record: string;
  greedyRecord: string;
  avgRounds: number;
  plan: string;
}

export interface StarterKeyCard {
  cardId: string;
  role: string;
}

export interface StarterDeckGuide {
  deckId: string;
  tier: "PRIMARY" | "SECONDARY";
  shortTabName: string;
  directorShort: string;
  archetypeTag: string;
  pace: string;
  hybridOverall: string;
  greedyOverall: string;
  overview: string;
  mulligan: string;
  mulliganCardIds: readonly string[];
  keyCards: readonly StarterKeyCard[];
  synergies: readonly string[];
  strengths: readonly string[];
  weaknesses: readonly string[];
  matchups: readonly StarterMatchupNote[];
}

export const STARTER_DECK_GUIDES: Readonly<Record<string, StarterDeckGuide>> = {
  "starter-kinetic-aggro": {
    deckId: "starter-kinetic-aggro",
    tier: "PRIMARY",
    shortTabName: "Kinetic Salvo Aggro",
    directorShort: "Foreman Vane",
    archetypeTag: "Dual-Arena Burn & Salvo Blitz",
    pace: "Fast (5–7 rounds)",
    hybridOverall: "87–53 (62.1%)",
    greedyOverall: "497–203 (71.0%)",
    overview:
      "Relentless low-curve aggression that pressures both arenas from Round 1. Foreman Vane's free +1/+0 Command Action turns cheap Salvo and Breach bodies into lethal threats, then deploys at 4 resources as a 5-damage-per-swing finisher.",
    mulligan:
      "Aggressively mulligan for two Turn-1/Turn-2 units and pitch 4–6 cost cards into your initial Public Manifest. Ideal openers pair an early Surface rusher with an Orbital attacker to split enemy defenses.",
    mulliganCardIds: ["KIN-01", "KIN-02", "STN-01", "KIN-03", "KIN-04"],
    keyCards: [
      { cardId: "DIR-01", role: "Deploy-4 closer dealing 5 damage per swing (3 ATK + Salvo 1 + 1 Colony ping)." },
      { cardId: "KIN-03", role: "3/2 Breach punishes low-HP Intercept walls and carries damage onto the Colony." },
      { cardId: "KIN-08", role: "2-cost Event granting +3/+0 and Breach — turns any Surface unit into a lethal wall-breaker." },
      { cardId: "KIN-21", role: "4-cost swing Event: removes a blocker, burns the Colony for 2, and replaces itself." },
    ],
    synergies: [
      "Stack Foreman Vane's Command Action (+1/+0) onto KIN-03 (Breach) or KIN-08 (Thruster Overburn, +3/+0 + Breach) to punch lethal carry-over damage straight through Intercept walls.",
      "Pressure Surface and Orbital simultaneously with KIN-04 (Mass-Driver Packet) and KIN-12 (Cinder-Class Corvette) so single-arena blockers cannot stabilize.",
      "Hold KIN-05 (Thermal-Lance Walker) and KIN-06 (Apogee Interceptor) for Hot-Drop trades when opponents leave a high-value engine unit exposed.",
    ],
    strengths: [
      "Fastest clock in the 8-deck field (#1 under Greedy at 71.0%, #2 under Hybrid at 62.1%); punishes slow draws and greedy ramp.",
      "Reach via KIN-11 On-Defeat burn, DIR-01 Colony ping, KIN-08 Breach burst, and KIN-21 closes games through walls.",
      "Consistent 24 one- and two-drop core rarely misses early pressure.",
    ],
    weaknesses: [
      "Self-damage from STN-01 and KIN-10 can backfire in tight races like the Kinetic Orbital mirror.",
      "DIR-01 (3/4) and low-HP attackers can stall against disciplined early trading, Triage healing, or CYB-14 sweeps.",
      "Runs low on gas past Round 7 if early attacks are absorbed by Shields and Intercept.",
    ],
    matchups: [
      {
        opponentId: "secondary-kinetic-orbital",
        verdict: "UNFAVORED",
        record: "7–13 (35%)",
        greedyRecord: "58–42 (58%)",
        avgRounds: 6.3,
        plan: "Race on Surface with Vane's earlier deploy (4 vs. 5) and remove KIN-16 quickly before Sera Kael's pings and STN-04/STN-05 healing flip the race.",
      },
      {
        opponentId: "starter-logistics-midrange",
        verdict: "EVEN",
        record: "10–10 (50%)",
        greedyRecord: "78–22 (78%)",
        avgRounds: 6.5,
        plan: "Push Colony damage before Dr. Linnea Cho stabilizes; save KIN-07/KIN-08/KIN-21 to punch through LOG-15 and LOG-16.",
      },
      {
        opponentId: "starter-cybernetics-control",
        verdict: "EVEN",
        record: "9–11 (45%)",
        greedyRecord: "69–31 (69%)",
        avgRounds: 7.1,
        plan: "Use KIN-03 and KIN-08 (+3/+0 Breach) to smash through CYB-01/CYB-03 walls and end the game before Arbiter-7 stabilizes.",
      },
      {
        opponentId: "starter-subversion-tempo",
        verdict: "FAVORED",
        record: "15–5 (75%)",
        greedyRecord: "80–20 (80%)",
        avgRounds: 6.0,
        plan: "Out-tempo bounce with cheap 1–2 drops and punish Nyx's lack of Intercept with relentless dual-arena Colony attacks.",
      },
      {
        opponentId: "secondary-logistics-drones",
        verdict: "FAVORED",
        record: "16–4 (80%)",
        greedyRecord: "79–21 (79%)",
        avgRounds: 6.4,
        plan: "Ignore 1/1 Drones without Intercept and race the Colony before Oren Vance hits 6 resources.",
      },
      {
        opponentId: "secondary-cybernetics-shields",
        verdict: "FAVORED",
        record: "13–7 (65%)",
        greedyRecord: "50–50 (50%)",
        avgRounds: 7.0,
        plan: "Use KIN-02/KIN-06 Bypass to strip Shields and close out with KIN-08 Breach before CYB-17/CYB-18 Triage engines take over.",
      },
      {
        opponentId: "secondary-subversion-denial",
        verdict: "FAVORED",
        record: "17–3 (85%)",
        greedyRecord: "83–17 (83%)",
        avgRounds: 6.0,
        plan: "Keep a 1-drop heavy curve so Renzo's resource exhaustion never strands your hand; race hard.",
      },
    ],
  },

  "starter-logistics-midrange": {
    deckId: "starter-logistics-midrange",
    tier: "PRIMARY",
    shortTabName: "Logistics Counter Sustain",
    directorShort: "Dr. Linnea Cho",
    archetypeTag: "Ramp, +1/+1 Counters & Triage Sustain",
    pace: "Midrange (7–8 rounds)",
    hybridOverall: "80–60 (57.1%)",
    greedyOverall: "346–354 (49.4%)",
    overview:
      "A durable midrange engine built on high-HP units, Colony healing, and permanent +1/+1 counter scaling. Dr. Linnea Cho keeps your board healthy from Command, then deploys at 5 resources with Triage 2 and permanent buffs every attack.",
    mulligan:
      "Prioritize early stabilizers like LOG-01, LOG-15, and STN-04 alongside a mid-game ramp or counter bridge (LOG-03, LOG-08). Resource 6-cost top end (LOG-18, LOG-20) on Turn 0 unless your early curve is already locked.",
    mulliganCardIds: ["LOG-01", "LOG-15", "STN-04", "LOG-08", "LOG-03"],
    keyCards: [
      { cardId: "DIR-04", role: "3/6 Triage 2 Director that heals 2 Colony HP and hands out a permanent +1/+1 counter every swing." },
      { cardId: "LOG-16", role: "Orbital 2/4 anchor that heals and grows your board while contesting Space." },
      { cardId: "LOG-17", role: "Midrange workhorse that converts sustained board presence into card/stat advantage." },
      { cardId: "LOG-20", role: "6/6 Breach closer creating two 1/1 Drones on entry — routinely closes games on the spot." },
    ],
    synergies: [
      "Pair Dr. Linnea Cho's Command Action (Heal 1) with high-HP Surface units like LOG-01, LOG-15, and LOG-04 to win repeated combat trades.",
      "Chain LOG-08 (Convoy Escort) and STN-06 (Adaptive Convergence) onto Triage or Breach bodies so they outgrow Cybernetics removal thresholds.",
      "Use LOG-09 (Bulldoze Through) with buffed Surface units to delete enemy Directors and Intercept walls without taking combat damage.",
    ],
    strengths: [
      "Best long-game stat scaling and Colony sustain in the primary set (#3 under Hybrid at 57.1%).",
      "Crushes Cybernetics Control (85% Hybrid) by ramping into LOG-18 and LOG-20 faster than single-target removal can answer.",
      "Strong resilience against chip burn thanks to Triage and STN-04 / LOG-21 healing.",
    ],
    weaknesses: [
      "Tall +1/+1 counter targets lose huge tempo to Subversion Tempo bounce (35% Hybrid).",
      "Light Orbital presence early (only 6 Orbital units) demands disciplined early trading against Kinetic.",
      "Plays much stronger with deliberate mulligans and blocking (+7.7 pts higher under Hybrid than Greedy).",
    ],
    matchups: [
      {
        opponentId: "starter-kinetic-aggro",
        verdict: "EVEN",
        record: "10–10 (50%)",
        greedyRecord: "22–78 (22%)",
        avgRounds: 6.5,
        plan: "Mulligan hard for LOG-01, LOG-15, and STN-04; trade early to survive to Round 5 when Dr. Cho reverses the race.",
      },
      {
        opponentId: "starter-cybernetics-control",
        verdict: "FAVORED",
        record: "17–3 (85%)",
        greedyRecord: "69–31 (69%)",
        avgRounds: 8.8,
        plan: "Spread +1/+1 counters so threats sit above CYB-08/CYB-21 HP thresholds, then overwhelm with LOG-20.",
      },
      {
        opponentId: "starter-subversion-tempo",
        verdict: "UNFAVORED",
        record: "7–13 (35%)",
        greedyRecord: "51–49 (51%)",
        avgRounds: 7.2,
        plan: "Avoid stacking all counters on one bounceable unit; lean on Triage and wide Surface pressure to race Nyx.",
      },
      {
        opponentId: "secondary-kinetic-orbital",
        verdict: "FAVORED",
        record: "13–7 (65%)",
        greedyRecord: "47–53 (47%)",
        avgRounds: 6.7,
        plan: "Contest Orbital early with LOG-02/LOG-16 and use Dr. Cho's Triage healing to outlast Sera Kael's mid-game push.",
      },
      {
        opponentId: "secondary-logistics-drones",
        verdict: "EVEN",
        record: "9–11 (45%)",
        greedyRecord: "71–29 (71%)",
        avgRounds: 8.2,
        plan: "Use Triage healing and superior mid-curve stats to out-trade Drone tokens, and save LOG-09 for Oren Vance or LOG-13.",
      },
      {
        opponentId: "secondary-cybernetics-shields",
        verdict: "EVEN",
        record: "9–11 (45%)",
        greedyRecord: "35–65 (35%)",
        avgRounds: 9.3,
        plan: "Use Breach (LOG-04, LOG-20) and LOG-09 removal to grind past Shields before CYB-18 takes over.",
      },
      {
        opponentId: "secondary-subversion-denial",
        verdict: "FAVORED",
        record: "15–5 (75%)",
        greedyRecord: "51–49 (51%)",
        avgRounds: 7.7,
        plan: "Ramp via LOG-03/LOG-21 to shrug off Renzo's resource exhaustion and stabilize with Dr. Cho.",
      },
    ],
  },

  "starter-cybernetics-control": {
    deckId: "starter-cybernetics-control",
    tier: "PRIMARY",
    shortTabName: "Cybernetics Intercept Control",
    directorShort: "Arbiter-7",
    archetypeTag: "Intercept Walls, Shields & Hard Removal",
    pace: "Control (9–12 rounds)",
    hybridOverall: "70–70 (50.0%)",
    greedyOverall: "327–373 (46.7%)",
    overview:
      "Classic late-game Control that locks down both arenas behind Intercept and Shielded walls while picking off threats with surgical defeat Events. Once Arbiter-7 deploys at 6 resources, its 4/7 Shielded Intercept body and On-Attack execution seal the game.",
    mulligan:
      "Keep early roadblocks (CYB-01, NEU-01, CYB-02, NEU-05, CYB-10) and at most one 3–4 cost removal spell. Resource 6–8 cost finishers (CYB-14, CYB-13) on Turn 0 — you will draw plenty of late game.",
    mulliganCardIds: ["CYB-01", "NEU-01", "CYB-02", "NEU-05", "CYB-03"],
    keyCards: [
      { cardId: "DIR-05", role: "Deploy-6 4/7 Orbital Intercept + Shielded wall that deletes exhausted ≤3 HP enemies every swing." },
      { cardId: "CYB-21", role: "4-cost flagship swing: defeats a ≤3 HP unit, grants a Shield, and heals 4 Colony HP." },
      { cardId: "CYB-20", role: "6-cost 4/7 Surface Intercept + Shielded + Armor 1 fortress that walls off Aggro single-handedly." },
      { cardId: "CYB-13", role: "8-cost 6/8 Orbital closer that deletes a ≤5-cost enemy on entry and dominates Space." },
    ],
    synergies: [
      "Use Arbiter-7's Command Action (Pay 1: Armor 1 on an Intercept unit) to make CYB-01, CYB-03, and NEU-05 stonewall early attackers.",
      "Pair Shielded Intercept walls (CYB-04, CYB-20) with CYB-07 (Barrier Recalibration) to refresh Shields and starve Aggro out of attacks.",
      "Hold CYB-14 (Sterilization Sweep) while your own board is Shielded — Shields absorb the 3-damage board wipe cleanly.",
    ],
    strengths: [
      "Best hard removal suite in the format (NEU-17, CYB-11, CYB-08, CYB-21, CYB-09, CYB-14) — sits right at 50.0% Hybrid.",
      "Dominates late-game mirrors (60% vs. Shields) and out-grinds Subversion Tempo (70% Hybrid) with CYB-02, CYB-08, and Arbiter-7.",
      "Capable of massive 20+ HP comebacks once double Intercept walls come online.",
    ],
    weaknesses: [
      "Heavily unfavored against Logistics Counter Sustain (15% Hybrid) when +1/+1 counters outgrow HP-based removal.",
      "Orbital Bypass units (Kinetic Orbital) pressure Space before Arbiter-7 arrives.",
      "Mirrors and grindy matches can stretch past 12+ rounds.",
    ],
    matchups: [
      {
        opponentId: "starter-kinetic-aggro",
        verdict: "EVEN",
        record: "11–9 (55%)",
        greedyRecord: "31–69 (31%)",
        avgRounds: 7.1,
        plan: "Prioritize Surface walls (CYB-01, NEU-05, CYB-03) and save CYB-08 / CYB-21 / NEU-17 to kill Foreman Vane immediately.",
      },
      {
        opponentId: "starter-logistics-midrange",
        verdict: "UNFAVORED",
        record: "3–17 (15%)",
        greedyRecord: "31–69 (31%)",
        avgRounds: 8.8,
        plan: "Save unconditional removal (CYB-09, CYB-13) for LOG-18/LOG-20 and pressure Orbital where Logistics is thin.",
      },
      {
        opponentId: "starter-subversion-tempo",
        verdict: "FAVORED",
        record: "14–6 (70%)",
        greedyRecord: "57–43 (57%)",
        avgRounds: 10.1,
        plan: "Lean on CYB-02 (2/3 Shielded), CYB-08 removal, and On-Play value (CYB-11) before deploying Arbiter-7 as a non-bounceable anchor.",
      },
      {
        opponentId: "secondary-kinetic-orbital",
        verdict: "UNFAVORED",
        record: "8–12 (40%)",
        greedyRecord: "49–51 (49%)",
        avgRounds: 9.3,
        plan: "Contest Orbital early with CYB-02 and CYB-04 so Sera Kael cannot chip freely; stabilize with CYB-21.",
      },
      {
        opponentId: "secondary-logistics-drones",
        verdict: "FAVORED",
        record: "12–8 (60%)",
        greedyRecord: "55–45 (55%)",
        avgRounds: 8.0,
        plan: "Save CYB-14 (Sterilization Sweep) for Drone swarms and hold CYB-09 for Oren Vance's big Breach finishers.",
      },
      {
        opponentId: "secondary-cybernetics-shields",
        verdict: "FAVORED",
        record: "12–8 (60%)",
        greedyRecord: "33–67 (33%)",
        avgRounds: 12.4,
        plan: "Play for card/deck longevity — save CYB-09 for CYB-18/CYB-20 and leverage Arbiter-7's free execution.",
      },
      {
        opponentId: "secondary-subversion-denial",
        verdict: "EVEN",
        record: "10–10 (50%)",
        greedyRecord: "71–29 (71%)",
        avgRounds: 8.8,
        plan: "Keep hitting resource drops to neutralize Renzo's tax, and kill SUB-10/SUB-11 before they snowball.",
      },
    ],
  },

  "starter-subversion-tempo": {
    deckId: "starter-subversion-tempo",
    tier: "PRIMARY",
    shortTabName: "Subversion Elusive Tempo",
    directorShort: "Nyx",
    archetypeTag: "Elusive Evasion, Exhaust & Bounce Tempo",
    pace: "Tempo (7–8 rounds)",
    hybridOverall: "64–76 (45.7%)",
    greedyOverall: "291–409 (41.6%)",
    overview:
      "A slippery tempo-control hybrid that leverages Elusive entry protection, Bypass shield-stripping, exhaust lockdowns, and bounce resets. Nyx taps down early blockers for free from Command, then deploys at 5 resources as a 4/5 Orbital Elusive card-draw engine.",
    mulligan:
      "Look for a clean 1-2-3 unit curve (SUB-01, SUB-04, STN-04, SUB-15, SUB-17) plus one tempo Event (SUB-08 or NEU-17). Resource 4–5 cost payoffs (SUB-20, SUB-18) early if your hand lacks Turn-1/Turn-2 plays.",
    mulliganCardIds: ["SUB-01", "SUB-04", "STN-04", "SUB-15", "SUB-08"],
    keyCards: [
      { cardId: "DIR-08", role: "Free Command exhaust (≤2 cost) early, then 4/5 Orbital Elusive that draws a card every attack." },
      { cardId: "SUB-17", role: "3/4 Bypass attacker that grows permanently (+1/+1) whenever it punishes an exhausted target." },
      { cardId: "SUB-21", role: "3-cost flagship tempo blowout: bounces an enemy, exhausts another, and draws a card." },
      { cardId: "SUB-18", role: "5-cost 5/5 Orbital Elusive closer that bounces any non-Director unit on entry." },
    ],
    synergies: [
      "Use Nyx's free Command exhaust (or SUB-02) to set up immediate NEU-17 (Point-Blank Salvo) kills and SUB-17 +1/+1 counter triggers.",
      "Chain SUB-01 / SUB-04 into SUB-15 (Chameleon Scavenger) to trigger its conditional On-Play card draw on Turn 2.",
      "Pair STN-04 (Xeno-Flora Scout, Heal 2) with SUB-16 (Aurora Drift-Sloop) optional self-bounce to replay healing and ready a resource.",
    ],
    strengths: [
      "Preys on Midrange engines: bounce erases Logistics +1/+1 counters (65% Hybrid) and Bypass shreds Cybernetics Shields (65% Hybrid).",
      "Strong card velocity from Nyx, SUB-15, and SUB-21 keeps pressure flowing into the mid-game.",
      "Balanced 16 Surface / 16 Orbital unit split lets you pivot arenas effortlessly.",
    ],
    weaknesses: [
      "Struggles in pure damage races against Kinetic's hyper-fast 1-drop blitz (25% vs. Salvo, 35% vs. Orbital).",
      "Hard removal from Cybernetics Control (30% Hybrid) punishes low-HP tempo threats once Arbiter-7 deploys.",
      "Requires tight sequencing between exhaust, bounce, and Colony racing.",
    ],
    matchups: [
      {
        opponentId: "starter-kinetic-aggro",
        verdict: "UNFAVORED",
        record: "5–15 (25%)",
        greedyRecord: "20–80 (20%)",
        avgRounds: 6.0,
        plan: "Mulligan for STN-04 healing, Nyx's early exhaust, and NEU-17 removal; stabilize first before racing Orbital.",
      },
      {
        opponentId: "starter-logistics-midrange",
        verdict: "FAVORED",
        record: "13–7 (65%)",
        greedyRecord: "49–51 (49%)",
        avgRounds: 7.2,
        plan: "Bounce counter-stacked units with SUB-08/SUB-21/SUB-18 to erase +1/+1 buffs and race in Orbital.",
      },
      {
        opponentId: "starter-cybernetics-control",
        verdict: "UNFAVORED",
        record: "6–14 (30%)",
        greedyRecord: "43–57 (43%)",
        avgRounds: 10.1,
        plan: "Press early with Bypass (SUB-03, SUB-17, SUB-20) and bounce CYB-20/CYB-13 to close before Arbiter-7 locks down the board.",
      },
      {
        opponentId: "secondary-kinetic-orbital",
        verdict: "UNFAVORED",
        record: "7–13 (35%)",
        greedyRecord: "14–86 (14%)",
        avgRounds: 6.8,
        plan: "Exhaust KIN-16/KIN-04 early with Nyx and SUB-02, and hold STN-05 Triage to stay ahead of the burn.",
      },
      {
        opponentId: "secondary-logistics-drones",
        verdict: "EVEN",
        record: "10–10 (50%)",
        greedyRecord: "69–31 (69%)",
        avgRounds: 6.5,
        plan: "Race past 1/1 Drones in Orbital and bounce high-cost ramp payoffs (LOG-12, LOG-13) with SUB-21/SUB-18.",
      },
      {
        opponentId: "secondary-cybernetics-shields",
        verdict: "FAVORED",
        record: "13–7 (65%)",
        greedyRecord: "58–42 (58%)",
        avgRounds: 9.0,
        plan: "Your Bypass + bounce suite dismantles Shielded midrange; deny Mara Solis's Shielded board state early.",
      },
      {
        opponentId: "secondary-subversion-denial",
        verdict: "EVEN",
        record: "10–10 (50%)",
        greedyRecord: "38–62 (38%)",
        avgRounds: 7.2,
        plan: "Out-value Renzo in the mid-game using Nyx's unconditional card draw and STN-04/STN-05 Colony sustain.",
      },
    ],
  },

  "secondary-kinetic-orbital": {
    deckId: "secondary-kinetic-orbital",
    tier: "SECONDARY",
    shortTabName: "Kinetic Orbital Skirmish",
    directorShort: "Capt. Sera Kael",
    archetypeTag: "Dual-Arena Orbital Synergy & Ping Tempo",
    pace: "Fast-Midrange (6–7 rounds)",
    hybridOverall: "89–51 (63.6%)",
    greedyOverall: "461–239 (65.9%)",
    overview:
      "A high-tempo dual-arena skirmish deck that pairs 15 Orbital threats with Surface payoffs that supercharge when you hold Space. Capt. Sera Kael pings enemy units whenever you deploy Orbital cards, then enters Space at 5 resources as a 4/5 Bypass leader.",
    mulligan:
      "Seek an early Orbital unit (KIN-02, KIN-04, KIN-16) alongside a Surface partner (KIN-01, KIN-15, STN-04) so Sera Kael's Command ping and KIN-15/KIN-19 dual-arena bonuses activate immediately.",
    mulliganCardIds: ["KIN-02", "KIN-04", "KIN-15", "KIN-16", "STN-04"],
    keyCards: [
      { cardId: "DIR-02", role: "Command ping (1 dmg after playing Orbital) enables KIN-17; deploys at 5 as 4/5 Orbital Bypass." },
      { cardId: "KIN-16", role: "2/2 Orbital Elusive + Salvo 1 — safe on entry and hits for 3 every turn in Space." },
      { cardId: "KIN-15", role: "2-cost 2/3 Surface attacker that swings as a 4/3 whenever you control any Orbital unit." },
      { cardId: "KIN-18", role: "5-cost Hot-Drop Surface threat that scales permanently (+1/+1) on every attack." },
    ],
    synergies: [
      "Play an Orbital unit, fire Sera Kael's Command ping at an enemy unit, then drop KIN-17 (Magma-Vein Driller) to immediately ready 1 resource.",
      "Hold both arenas to upgrade KIN-19 (Ion-Squall Surge) from 2 damage to a crisp 4-damage removal spell.",
      "Combine STN-04 and STN-05 (Symbiotic Sky-Manta, Elusive + Triage 1) with aggressive Orbital racing to win base races effortlessly.",
    ],
    strengths: [
      "Top overall performer under Hybrid ISMCTS (63.6%), with positive matchups across six of seven opponents.",
      "Higher staying power than primary Kinetic thanks to STN-04/STN-05 healing, Sera Kael pings, and KIN-18 scaling.",
      "Flexible removal (KIN-07, KIN-19, KIN-21, Sera Kael pings) clears blockers and strips Shields without losing tempo.",
    ],
    weaknesses: [
      "Logistics Counter Sustain (35% Hybrid) can out-heal its slightly slower deploy-5 clock once Dr. Cho lands.",
      "Losing Orbital control turns off KIN-15's +2/+0 bonus and KIN-19's 4-damage mode.",
      "Tight mana curve on Turns 3–4 demands careful resourcing.",
    ],
    matchups: [
      {
        opponentId: "starter-kinetic-aggro",
        verdict: "FAVORED",
        record: "13–7 (65%)",
        greedyRecord: "42–58 (42%)",
        avgRounds: 6.3,
        plan: "Leverage STN-04/STN-05 healing and Sera Kael pings to pick off 1-HP/2-HP attackers and win the Orbital race.",
      },
      {
        opponentId: "starter-logistics-midrange",
        verdict: "UNFAVORED",
        record: "7–13 (35%)",
        greedyRecord: "53–47 (53%)",
        avgRounds: 6.7,
        plan: "Claim Space early with KIN-04/KIN-16 and save KIN-19/KIN-21 to stop Dr. Cho's Triage before LOG-20 arrives.",
      },
      {
        opponentId: "starter-cybernetics-control",
        verdict: "FAVORED",
        record: "12–8 (60%)",
        greedyRecord: "51–49 (51%)",
        avgRounds: 9.3,
        plan: "Use Bypass (KIN-02, KIN-06, DIR-02) to crack Shielded Orbital walls and keep pressure across both arenas.",
      },
      {
        opponentId: "starter-subversion-tempo",
        verdict: "FAVORED",
        record: "13–7 (65%)",
        greedyRecord: "86–14 (86%)",
        avgRounds: 6.8,
        plan: "Out-damage Subversion in Space with KIN-16/KIN-04 and use Sera Kael pings to finish off fragile units.",
      },
      {
        opponentId: "secondary-logistics-drones",
        verdict: "FAVORED",
        record: "15–5 (75%)",
        greedyRecord: "91–9 (91%)",
        avgRounds: 5.8,
        plan: "Fly over Surface Drones in Orbital and close out before Oren Vance's 6–7 cost finishers hit the table.",
      },
      {
        opponentId: "secondary-cybernetics-shields",
        verdict: "FAVORED",
        record: "12–8 (60%)",
        greedyRecord: "61–39 (61%)",
        avgRounds: 8.1,
        plan: "Ping off Shields with Sera Kael's Command Action, then punch through with Bypass and KIN-20 Breach.",
      },
      {
        opponentId: "secondary-subversion-denial",
        verdict: "FAVORED",
        record: "17–3 (85%)",
        greedyRecord: "77–23 (77%)",
        avgRounds: 7.2,
        plan: "Your dual-arena synergy and STN-04/STN-05 healing outlast Renzo's resource disruption.",
      },
    ],
  },

  "secondary-logistics-drones": {
    deckId: "secondary-logistics-drones",
    tier: "SECONDARY",
    shortTabName: "Logistics Drone Ramp",
    directorShort: "Planner Oren Vance",
    archetypeTag: "Drone Token Generation & Breach Ramp",
    pace: "Ramp-Midrange (6–8 rounds)",
    hybridOverall: "50–90 (35.7%)",
    greedyOverall: "187–513 (26.7%)",
    overview:
      "An industrial ramp deck that floods the Surface with 1/1 Drone tokens to fuel sacrifices, buffs, and massive 6–7 cost Breach finishers. Planner Oren Vance fabricates a 1/1 Drone for 1 resource from Command, then deploys at 6 as a 5/7 Armor 1 Breach juggernaut.",
    mulligan:
      "Look for early board presence (LOG-01, STN-01, LOG-10, NEU-05) plus a Round-3 ramp bridge (LOG-03 or LOG-14). Resource 6–7 cost bombs (LOG-06, LOG-13, LOG-20) on Turn 0 — you will draw into them once ramped.",
    mulliganCardIds: ["LOG-01", "STN-01", "LOG-10", "NEU-05", "LOG-14"],
    keyCards: [
      { cardId: "DIR-03", role: "Pay-1 Command Drone factory early; deploys at 6 as a 5/7 Breach Armor 1 monster that spawns Drones." },
      { cardId: "LOG-11", role: "3/4 Surface attacker that sacrifices a Drone on attack to swing as a 5/6." },
      { cardId: "LOG-14", role: "3-cost Event ramping 1 resource AND spawning two 1/1 Drones to bridge straight into 5–6 drops." },
      { cardId: "LOG-13", role: "7-cost 7/8 Breach Armor 1 closer that sweeps all other Surface units for 2 damage on entry." },
    ],
    synergies: [
      "Generate steady 1/1 Drones with Oren Vance's Command Action, LOG-10 (Ferrocrete Paver), and LOG-14 to feed LOG-11 (Quota Taskmaster) +2/+2 swings.",
      "Play LOG-12 (Bulk-Ore Barge) on Turn 5 to immediately ready 2 resources and double-spell alongside a 2-drop or Intercept wall.",
      "Sequence NEU-05 (Prefab Trench-Wall) and LOG-05 (Orbital Seed-Vault) to buy time until Oren Vance, LOG-20, and LOG-13 close the game.",
    ],
    strengths: [
      "Explosive top end: LOG-06, LOG-20, LOG-13, and Oren Vance are the heaviest Breach finishers in the set.",
      "Thrives under deeper tactical planning (Hybrid ISMCTS plays it +9.0 pts stronger than Greedy, going even with Logistics Midrange and Subversion Tempo).",
      "LOG-13's 2-damage Surface sweep punishes cluttered ground boards.",
    ],
    weaknesses: [
      "Light Colony healing compared to primary Logistics makes fast Kinetic races tough (20–25% Hybrid).",
      "1/1 Drones lack Intercept and bounce off Armor 1 walls like Cybernetics Shields (20% Hybrid).",
      "6 high-cost finishers can clump in opening hands if you don't mulligan aggressively.",
    ],
    matchups: [
      {
        opponentId: "starter-kinetic-aggro",
        verdict: "UNFAVORED",
        record: "4–16 (20%)",
        greedyRecord: "21–79 (21%)",
        avgRounds: 6.4,
        plan: "Mulligan hard for NEU-05 Intercept walls, LOG-01, and LOG-05 Triage; survive to Round 5–6 to turn the corner.",
      },
      {
        opponentId: "starter-logistics-midrange",
        verdict: "EVEN",
        record: "11–9 (55%)",
        greedyRecord: "29–71 (29%)",
        avgRounds: 8.2,
        plan: "Ramp aggressively with LOG-14/LOG-21 to slam LOG-13/LOG-20 over Dr. Cho's mid-curve board.",
      },
      {
        opponentId: "starter-cybernetics-control",
        verdict: "UNFAVORED",
        record: "8–12 (40%)",
        greedyRecord: "45–55 (45%)",
        avgRounds: 8.0,
        plan: "Overwhelm single-target removal with wide Drone production and Breach finishers (DIR-03, LOG-20, LOG-13) while playing around CYB-14.",
      },
      {
        opponentId: "starter-subversion-tempo",
        verdict: "EVEN",
        record: "10–10 (50%)",
        greedyRecord: "31–69 (31%)",
        avgRounds: 6.5,
        plan: "Go wide with Drones so bounce loses efficiency, and contest Space with LOG-02, LOG-05, and LOG-12.",
      },
      {
        opponentId: "secondary-kinetic-orbital",
        verdict: "UNFAVORED",
        record: "5–15 (25%)",
        greedyRecord: "9–91 (9%)",
        avgRounds: 5.8,
        plan: "Use LOG-05 (Orbital Intercept + Triage 1) and LOG-12 to contest Space while racing Surface with LOG-11.",
      },
      {
        opponentId: "secondary-cybernetics-shields",
        verdict: "UNFAVORED",
        record: "4–16 (20%)",
        greedyRecord: "18–82 (18%)",
        avgRounds: 7.8,
        plan: "Pop Shields with 1/1 Drones before sending LOG-11, DIR-03, and LOG-13 Breach attacks into Surface.",
      },
      {
        opponentId: "secondary-subversion-denial",
        verdict: "UNFAVORED",
        record: "8–12 (40%)",
        greedyRecord: "34–66 (34%)",
        avgRounds: 7.2,
        plan: "Lean on LOG-03, LOG-14, and LOG-12 resource readying to shrug off Renzo's resource exhaustion.",
      },
    ],
  },

  "secondary-cybernetics-shields": {
    deckId: "secondary-cybernetics-shields",
    tier: "SECONDARY",
    shortTabName: "Cybernetics Shielded Midrange",
    directorShort: "Mara Solis",
    archetypeTag: "Shield Synergy, Triage & Card Filtering",
    pace: "Midrange-Control (8–11 rounds)",
    hybridOverall: "66–74 (47.1%)",
    greedyOverall: "416–284 (59.4%)",
    overview:
      "A unit-heavy Shielded midrange deck (33 units!) that grinds opponents down through layered Shields, Triage healing, and constant card filtering. Mara Solis loots whenever you control a Shielded unit, then deploys at 5 as a 4/6 Armor 1 leader handing out fresh Shields every swing.",
    mulligan:
      "Prioritize an early Shielded unit (CYB-02, CYB-04) to turn on Mara Solis's loot engine immediately, paired with CYB-01 or CYB-15 on Surface. Resource 6-cost top end early.",
    mulliganCardIds: ["CYB-01", "CYB-02", "CYB-15", "CYB-04", "CYB-16"],
    keyCards: [
      { cardId: "DIR-06", role: "Free Command loot (with a Shielded unit); deploys at 5 as 4/6 Armor 1 granting a Shield token on attack." },
      { cardId: "CYB-16", role: "3-cost 2/4 Orbital Triage 1 that gives another Orbital unit a Shield token on play." },
      { cardId: "CYB-17", role: "4-cost 2/4 Surface Shielded + Triage 2 — absorbs two hits while healing your Colony every swing." },
      { cardId: "CYB-18", role: "6-cost 4/7 Orbital Armor 1 closer that draws a card and heals 2 Colony HP every attack." },
    ],
    synergies: [
      "Keep a Shielded unit on board (CYB-02, CYB-04, CYB-17) from Round 2 onward to activate Mara Solis's free draw-and-discard filtering every turn.",
      "Chain CYB-02 → CYB-16 (gives CYB-02 a fresh Shield) → CYB-18 to build an unbreakable Orbital engine.",
      "Pair CYB-15 (Myco-Link Sensor Node, Intercept + On Defeat: Draw 1) with CYB-19 (Distributed Consensus) to bury opponents in card advantage.",
    ],
    strengths: [
      "Massive Colony sustain via Triage (CYB-16, CYB-17, STN-05), STN-04, CYB-19, CYB-21, and CYB-18.",
      "Smooth card selection from Mara Solis looting prevents flood and finds CYB-21 / CYB-20 on time (#3 under Greedy at 59.4%).",
      "Crushes Drone/wide strategies (80% Hybrid, 82% Greedy) that struggle to crack Armor 1 + Shielded walls.",
    ],
    weaknesses: [
      "Bypass units (Subversion Tempo 35%, Kinetic Orbital 40%) strip Shields and ignore Intercept.",
      "Lower early Attack means it plays from behind until Round 4–5.",
      "Relies heavily on CYB-21 as its primary removal spell, making Cybernetics Control mirrors tough (40% Hybrid).",
    ],
    matchups: [
      {
        opponentId: "starter-kinetic-aggro",
        verdict: "UNFAVORED",
        record: "7–13 (35%)",
        greedyRecord: "50–50 (50%)",
        avgRounds: 7.0,
        plan: "Stack Surface Intercept (CYB-01, CYB-15, CYB-03) and rush to CYB-17 Triage 2 + Mara Solis deploy on 5.",
      },
      {
        opponentId: "starter-logistics-midrange",
        verdict: "EVEN",
        record: "11–9 (55%)",
        greedyRecord: "65–35 (65%)",
        avgRounds: 9.3,
        plan: "Dominate Orbital with CYB-04/CYB-16/CYB-18 where Logistics has few answers, and trade Shields cleanly on Surface.",
      },
      {
        opponentId: "starter-cybernetics-control",
        verdict: "UNFAVORED",
        record: "8–12 (40%)",
        greedyRecord: "67–33 (67%)",
        avgRounds: 12.4,
        plan: "Leverage Mara Solis's earlier deploy (5 vs. 6) and CYB-18 card draw; watch your deck size in long Fatigue-prone mirrors.",
      },
      {
        opponentId: "starter-subversion-tempo",
        verdict: "UNFAVORED",
        record: "7–13 (35%)",
        greedyRecord: "42–58 (42%)",
        avgRounds: 9.0,
        plan: "Protect your Triage units and force Nyx to trade; use CYB-21 to swing back from bounce tempo losses.",
      },
      {
        opponentId: "secondary-kinetic-orbital",
        verdict: "UNFAVORED",
        record: "8–12 (40%)",
        greedyRecord: "39–61 (39%)",
        avgRounds: 8.1,
        plan: "Fortify Orbital with CYB-04, CYB-16, and CYB-06 so Sera Kael cannot chip Shields for free.",
      },
      {
        opponentId: "secondary-logistics-drones",
        verdict: "FAVORED",
        record: "16–4 (80%)",
        greedyRecord: "82–18 (82%)",
        avgRounds: 7.8,
        plan: "Armor 1 (CYB-03, CYB-06, DIR-06, CYB-20) blanks 1/1 Drones completely; out-heal their early push.",
      },
      {
        opponentId: "secondary-subversion-denial",
        verdict: "EVEN",
        record: "9–11 (45%)",
        greedyRecord: "71–29 (71%)",
        avgRounds: 8.3,
        plan: "Keep hitting resources through Renzo's tax and use CYB-17/CYB-21 healing to outlast his fast curve.",
      },
    ],
  },

  "secondary-subversion-denial": {
    deckId: "secondary-subversion-denial",
    tier: "SECONDARY",
    shortTabName: "Subversion Resource Denial",
    directorShort: "Broker Renzo",
    archetypeTag: "Bypass Aggro-Tempo & Resource Exhaustion",
    pace: "Fast-Tempo (6–8 rounds)",
    hybridOverall: "54–86 (38.6%)",
    greedyOverall: "275–425 (39.3%)",
    overview:
      "A punchy Dominion-backed tempo deck that attacks the opponent's resource curve while sneaking Bypass damage past Intercept and Shields. Broker Renzo taxes enemy resources from Command (Pay 1) and deploys early at 4 resources as a 3/4 Bypass attacker that keeps exhausting enemy mana every swing.",
    mulligan:
      "Keep an aggressive Turn-1/Turn-2 start (SUB-01, STN-01, SUB-10, SUB-04) plus SUB-11 on 3. Resource 4–6 cost payoffs (STN-02, SUB-13) early so you can double-spell and deploy Renzo right on Round 3/4.",
    mulliganCardIds: ["SUB-01", "STN-01", "SUB-10", "SUB-04", "SUB-11"],
    keyCards: [
      { cardId: "DIR-07", role: "Deploy-4 3/4 Surface Bypass leader that exhausts 1 ready enemy resource on every attack." },
      { cardId: "SUB-10", role: "2-cost 3/2 Bypass threat that readies 1 of your resources whenever it hits the enemy Colony." },
      { cardId: "SUB-11", role: "3-cost 3/3 that exhausts an enemy resource on play — chains brutally with Renzo's deploy turn." },
      { cardId: "SUB-13", role: "6-cost 5/5 Orbital Hot-Drop + Bypass closer that exhausts an enemy unit in either arena on attack." },
    ],
    synergies: [
      "Sequence SUB-10 (readies your resource on Colony hit) into SUB-11 and Broker Renzo (exhausting opponent resources) to create a massive effective mana gap.",
      "Pair exhaust triggers (SUB-02, SUB-05, SUB-09, SUB-20) with SUB-12 (Hijacked Tug) and NEU-17 (Point-Blank Salvo) to remove or bounce tapped blockers.",
      "Attack early with Bypass units (SUB-03, SUB-10, DIR-07, SUB-20) to ignore Intercept walls and punish Shielded openers.",
    ],
    strengths: [
      "Fast deploy-4 Director plus resource denial locks slow ramp decks like Logistics Drones off their 6-cost turns (60% Hybrid).",
      "Holds even against both Cybernetics decks (50% Control, 55% Shields) and the Subversion mirror (50%).",
      "Strong closer reach with SUB-06, SUB-20, and SUB-13 Hot-Drop.",
    ],
    weaknesses: [
      "Minimal Colony healing (and self-damage from STN-01) hurts badly in pure races against Kinetic (15% Hybrid).",
      "Resource exhaustion loses bite against cheap 1–2 cost curves or Logistics ramp (25% vs. Counter Sustain).",
      "Needs to close before Control stabilizes with multi-unit removal.",
    ],
    matchups: [
      {
        opponentId: "starter-kinetic-aggro",
        verdict: "UNFAVORED",
        record: "3–17 (15%)",
        greedyRecord: "17–83 (17%)",
        avgRounds: 6.0,
        plan: "Tax Kinetic's Turn-3/4 plays with SUB-11/Renzo and use SUB-02/SUB-09/NEU-17 to disrupt Foreman Vane early.",
      },
      {
        opponentId: "starter-logistics-midrange",
        verdict: "UNFAVORED",
        record: "5–15 (25%)",
        greedyRecord: "49–51 (49%)",
        avgRounds: 7.7,
        plan: "Delay Dr. Cho's Turn-5 deploy with resource exhaustion and press Orbital with SUB-04/SUB-20 before Triage takes over.",
      },
      {
        opponentId: "starter-cybernetics-control",
        verdict: "EVEN",
        record: "10–10 (50%)",
        greedyRecord: "29–71 (29%)",
        avgRounds: 8.8,
        plan: "Deny Arbiter-7's 6-resource turn with Renzo + SUB-11 and strip Shields with Bypass before Control stabilizes.",
      },
      {
        opponentId: "starter-subversion-tempo",
        verdict: "EVEN",
        record: "10–10 (50%)",
        greedyRecord: "62–38 (62%)",
        avgRounds: 7.2,
        plan: "Leverage Renzo's earlier deploy (4 vs. Nyx's 5) and SUB-10 mana bursts to close before Nyx out-draws you.",
      },
      {
        opponentId: "secondary-kinetic-orbital",
        verdict: "UNFAVORED",
        record: "3–17 (15%)",
        greedyRecord: "23–77 (23%)",
        avgRounds: 7.2,
        plan: "Contest Orbital with SUB-04/SUB-05/SUB-12 and exhaust KIN-16 before Sera Kael's dual-arena engine snowballs.",
      },
      {
        opponentId: "secondary-logistics-drones",
        verdict: "FAVORED",
        record: "12–8 (60%)",
        greedyRecord: "66–34 (66%)",
        avgRounds: 7.2,
        plan: "Tax Oren Vance off his 6-resource deploy turn and punish his lack of early healing with Bypass Colony pressure.",
      },
      {
        opponentId: "secondary-cybernetics-shields",
        verdict: "EVEN",
        record: "11–9 (55%)",
        greedyRecord: "29–71 (29%)",
        avgRounds: 8.3,
        plan: "Bypass rips through Mara Solis's Shields; bounce or exhaust CYB-17 before Triage 2 stabilizes the race.",
      },
    ],
  },
};
