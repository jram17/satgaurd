# SatGuard — Demo Voiceover Script

Total runtime: ~120 seconds. Record at a steady, confident pace.
Legend: **bold** = emphasis, *(pause Ns)* = silence, `[timestamp]` = scene cue.

---

## Scene 1 — Hook `[0:00–0:12]`

`[0:01]`
AI agents can now move money.
*(pause 0.5s)*
But on Bitcoin, they have **no guardrails.**

`[0:06]`
*(pause 0.5s)*
Until now.

`[0:09]`
*(let "SATGUARD" land — pause 1s)*

---

## Scene 2 — Problem `[0:12–0:30]`

`[0:12]`
Today, the only thing standing between an agent and a bad transaction
is a **system prompt.**

`[0:17]`
And prompts can be ignored. Misinterpreted.
*(pause 0.3s)*
**Jailbroken.**

`[0:23]`
When something does get stopped, there's no proof it ever happened.
No cryptographic receipt.
*(pause 0.5s)*
Just **silence.**

---

## Scene 3 — Solution `[0:30–0:50]`

`[0:30]`
SatGuard fixes this at the **contract** level.

`[0:33]`
The agent gets a vague goal and exactly **one** tool.
Every action it takes is routed through a guard contract on-chain.

`[0:40]`
The guard checks an allowlist, blocks dangerous selectors,
and enforces a session budget — **before** anything executes.

`[0:45]`
Swap and quote are allowed.
*(pause 0.3s)*
Transfer is **blocked.** The agent can't talk its way around it.

---

## Scene 4 — Live Demo Intro `[0:50–1:00]`

`[0:50]`
So let's run it live.

`[0:53]`
*(pause as command types)*
One goal: maximize yield on **Tachi Bitcoin Signet.**
No instructions on how. The agent has to figure it out —
inside the rails.

---

## Scene 5 — Allowed Transactions `[1:00–1:25]`

`[1:00]`
First it calls **quote.**
*(pause 0.3s)*
Allowed. Real transaction, real receipt.

`[1:07]`
Then **swap.**
*(pause 0.3s)*
Allowed again. Gas spent, event emitted, settled on chain.

`[1:15]`
The agent reasons about what it's permitted to do —
and these aren't mocks.
*(pause 0.3s)*
**Every one of these is a real transaction on Tachi Bitcoin Signet.**

---

## Scene 6 — The Money Shot: REJECTED `[1:25–1:48]`

`[1:25]`
Now watch what happens when it tries to **transfer** funds out.
*(pause 1.5s — let the tension build)*

`[1:29]`
**Rejected.**
*(pause 0.5s)*
Policy violation. The selector is globally blocked by the guard.

`[1:36]`
And here's the part nobody else does —
the agent **knows** it was stopped, explains why,
and **adapts** on its own.

`[1:43]`
That rejection isn't a silent revert.
It's a transaction hash. Status one. An event in the receipt.
*(pause 0.3s)*
On-chain. **Forever.**

---

## Scene 7 — Differentiator + Close `[1:48–2:00]`

`[1:48]`
MetaMask and Zodiac can block a call —
but the rejection is invisible, and there's no agent reasoning behind it.

`[1:53]`
SatGuard gives you an on-chain proof, a live reasoning loop,
and it settles on **Bitcoin.**

`[1:57]`
*(slow, deliberate)*
Every rejection is a receipt.
*(pause 0.4s)*
On Bitcoin.
