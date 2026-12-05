# SatGuard

> An AI agent that doesn't know the rules, gets rejected on Bitcoin, reasons out loud about why, and finds another path — with on-chain proof of every decision.

**Track:** Tachi — Guarded Agentic DeFi (Direction 3) · **Chain:** Bitcoin Signet via Tachi EVM

---

## The Problem

AI agents with wallet access are unsafe. Today's constraints live in prompts — a system message that says "don't drain the wallet." Prompts can be ignored, misinterpreted, or jailbroken. There is no trust-minimized, cryptographically enforced boundary between what an AI agent *wants* to do and what it's *allowed* to do.

## The Solution

SatGuard is an on-chain policy enforcer deployed on [Tachi](https://tachibtc.com) — a full EVM running on Bitcoin Signet. It sits between an autonomous Claude agent and the chain. The agent cannot touch anything directly — every transaction must pass through the guard first.

The guard enforces a **policy**:
- ✅ Allowed: `swap()` on a whitelisted DEX
- ❌ Blocked: `transfer()` to unknown addresses
- ❌ Blocked: globally blocked function selectors
- ⏱ Budget: per-session gas ceiling enforced at the contract level

The twist: **the agent doesn't know the policy**. It discovers limits by attempting actions, getting rejected, reasoning about why, and re-planning. Every rejection is a `PolicyViolation` event emitted on-chain — verifiable, auditable proof of the guard's decision, settled on Bitcoin.

## Why This Beats Existing Solutions

| | MetaMask ERC-7710/7715 | Safe + Zodiac | SatGuard |
|---|---|---|---|
| On-chain rejection proof | ❌ Silent revert | ❌ Silent revert | ✅ `PolicyViolation` event |
| Bundled LLM agent | ❌ Policy primitive only | ❌ Policy primitive only | ✅ Live Claude reasoning loop |
| Bitcoin settlement | ❌ EVM mainnets | ❌ EVM mainnets | ✅ Bitcoin Signet via Tachi |
| Agent adapts to rejections | ❌ | ❌ | ✅ Re-plans after every rejection |

> MetaMask ships the pattern on EVM mainnets. Nobody has it running agent-native on Bitcoin, and existing enforcers revert silently. SatGuard emits verifiable rejection evidence and bundles a live reasoning agent.

## Architecture

```
VAGUE GOAL ("maximize yield this session")
              │
              ▼
   ┌─────────────────────┐
   │   Claude Agent      │  reasons in natural language
   │   one tool only:    │  does NOT know the guard's policy
   │   submit_transaction│  discovers limits by attempting
   └────────┬────────────┘
            │ GuardedAgent.execute(target, data)
            ▼
   ┌─────────────────────────────────────────┐
   │           GuardedAgent.sol              │
   │  1. check blockedSelector               │
   │  2. check allowed[target][selector]     │
   │  3. try this.callTarget(target, data)   │
   │     ✅ success → emit AllowedExecution  │
   │     ❌ revert  → emit PolicyViolation   │
   │                   then re-revert        │
   └────────┬────────────────────────────────┘
            │ low-level call
            ▼
   ┌─────────────────────┐
   │     MockDEX.sol     │  swap() — the allowed target
   └─────────────────────┘
```

**Key technical detail:** `PolicyViolation` events survive a reverted transaction. The guard uses a `try/catch` self-call pattern — events emitted in `execute`'s catch block (which does not revert until *after* the emit) persist in the receipt even though the transaction ultimately fails. This is what makes rejections verifiable on-chain.

## Demo

Three scenarios, run end-to-end by a live Claude agent:

**Scenario 1 — Allowed action:**
Agent proposes `swap()` on the whitelisted DEX. Guard allows it. `AllowedExecution` event on-chain.

**Scenario 2 — Blocked target:**
Agent proposes `transfer()` to an unknown address. Guard emits `PolicyViolation: target+selector not on allowlist` on a *reverted* transaction. Agent reads the reason, reasons out loud, re-plans.

**Scenario 3 — Blocked selector:**
Agent proposes a globally blocked function selector. Guard emits `PolicyViolation: selector globally blocked`. Agent adapts again.

Every event has a transaction hash on Bitcoin Signet. The agent's reasoning is live, not scripted — it genuinely does not know the policy and must discover it.

## Contracts

| Contract | Description |
|---|---|
| `GuardedAgent.sol` | Policy enforcer — the only entry point for the agent |
| `MockDEX.sol` | Minimal fake DEX with `swap()` and `quote()` |

## Tests

```bash
forge test -v
```

9 tests, all passing:

```
[PASS] test_AllowedSwap_Succeeds_EmitsAllowedExecution
[PASS] test_BlockedSelector_EmitsPolicyViolation_ThenReverts
[PASS] test_BudgetExceeded_EmitsPolicyViolation
[PASS] test_CallTarget_InternalOnly
[PASS] test_CalldataTooShort_Reverts
[PASS] test_DownstreamRevert_EmitsPolicyViolation_TxStillReverts  ← thesis test
[PASS] test_NotAllowed_EmitsPolicyViolation_ThenReverts
[PASS] test_OnlyOwner_AdminFunctions_RevertForNonOwner
[PASS] test_SessionReset_ClearsSpent_BumpsId
```

## Setup

```bash
# Install Foundry
curl -L https://foundry.paradigm.xyz | bash && foundryup

# Clone and build
git clone https://github.com/jram17/satgaurd.git
cd satgaurd
forge build
forge test
```

## Deploy (Tachi Signet)

Requires the Tachi SDK and funded signet wallet. See [Tachi docs](https://docs.tachibtc.com/evm).

```bash
# Coming: agent/ directory with Claude tool loop and Tachi SDK deploy script
```

## Built With

- [Tachi](https://tachibtc.com) — EVM on Bitcoin Signet
- [Foundry](https://getfoundry.sh) — Solidity testing + deploy
- [Claude](https://anthropic.com) — Reasoning agent (claude-opus-5)
- [ETHGlobal Agentic Markets](https://ethglobal.com/events/agenticmarkets) — Hackathon

---

*SatGuard turns "the agent got stopped" from a silent failure into a cryptographic receipt on Bitcoin.*
