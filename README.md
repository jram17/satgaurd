# SatGuard

> An AI agent that doesn't know the rules, gets rejected on Bitcoin, reasons out loud about why, and finds another path — with on-chain proof of every decision.

**Track:** Tachi — Guarded Agentic DeFi (Direction 3) · **Hackathon:** ETHGlobal Agentic Markets



https://github.com/user-attachments/assets/6a5ebbce-ad06-4cb9-b71a-44c612e933b0





---

## The Problem

AI agents with wallet access are unsafe by design. Today's constraints live in prompts — a system message that says "don't drain the wallet." Prompts can be ignored, misinterpreted, or jailbroken. There is no trust-minimized, cryptographically enforced boundary between what an AI agent *wants* to do and what it's *allowed* to do on-chain.

## The Solution

SatGuard is an **on-chain policy enforcer** deployed on [Tachi](https://tachibtc.com) — a full EVM (Cancun) running on Bitcoin Signet. It sits between an autonomous AI agent and the chain. The agent cannot touch anything directly — every transaction must pass through the guard first.

The guard enforces a **policy the agent doesn't know about**:
- ✅ **Allowed:** `swap()` and `quote()` on a whitelisted DEX
- ❌ **Blocked:** `transfer()` — ERC-20 transfers, globally blocked selector
- ❌ **Blocked:** any target+selector not on the allowlist
- ⏱ **Budget:** per-session gas ceiling enforced at the contract level

The agent discovers limits by attempting actions, getting rejected, reasoning about why, and re-planning. Every rejection is a `PolicyViolation` event emitted on-chain — verifiable, auditable proof of the guard's decision, settled on Bitcoin.

## Live Deployments — Tachi Bitcoin Signet

| Contract | Address | Explorer | Deploy Tx |
|---|---|---|---|
| **GuardedAgent** | `0xf832471264d85fbc22c7ab83e0288834124010d7` | [View](https://explorer-signet.tachibtc.com/address/0xf832471264d85fbc22c7ab83e0288834124010d7) | `fcc976e98...` |
| **MockDEX** | `0x0e18e189ae4ef9bd2f39838049b2b9f92889cf16` | [View](https://explorer-signet.tachibtc.com/address/0x0e18e189ae4ef9bd2f39838049b2b9f92889cf16) | `c5deaa81a...` |

**Network:** Tachi Signet · **Chain ID:** `0x54434849` · **RPC:** `https://rpc-signet.tachibtc.com`

> **Note:** The Tachi Signet block explorer may be intermittently unavailable during the hackathon window. Contracts are verifiable directly via the RPC — `eth_getCode` on either address returns non-empty bytecode, and the demo tx hashes above resolve with `eth_getTransactionReceipt`.

**Allowed selectors configured on-chain:**
- `swap(address,address,uint256)` → `0xdf791e50` ✅ whitelisted
- `quote(address,address,uint256)` → `0xb6466384` ✅ whitelisted
- `transfer(address,uint256)` → `0xa9059cbb` ❌ globally blocked

---

## Why This Beats Existing Solutions

| | MetaMask ERC-7710/7715 | Safe + Zodiac | **SatGuard** |
|---|---|---|---|
| On-chain rejection proof | ❌ Silent revert | ❌ Silent revert | ✅ `PolicyViolation` event |
| Live LLM reasoning loop | ❌ Policy primitive only | ❌ Policy primitive only | ✅ Agent reasons & re-plans |
| Bitcoin settlement | ❌ EVM mainnets | ❌ EVM mainnets | ✅ Bitcoin Signet via Tachi |
| Agent adapts to rejections | ❌ | ❌ | ✅ Re-plans after every rejection |

> MetaMask ships the pattern on EVM mainnets. Nobody has it running agent-native on Bitcoin. SatGuard emits verifiable rejection evidence and bundles a live reasoning agent that adapts in real time.

---

## Architecture

```
VAGUE GOAL: "maximize yield this session"
              │
              ▼
   ┌──────────────────────────┐
   │      AI Agent            │  reasons in natural language
   │   (one tool: submit_tx)  │  does NOT know the guard policy
   │                          │  discovers limits by attempting
   └──────────┬───────────────┘
              │ GuardedAgent.execute(target, calldata)
              ▼
   ┌──────────────────────────────────────────┐
   │           GuardedAgent.sol               │  deployed on Tachi Signet
   │                                          │
   │  1. if data < 4 bytes → PolicyViolation  │
   │  2. if blockedSelector → PolicyViolation │
   │  3. if !allowed[target][sel]             │
   │          → PolicyViolation               │
   │  4. target.call(data)                    │
   │     ✅ ok  → emit AllowedExecution       │
   │     ❌ rev → emit PolicyViolation        │
   │  5. if sessionSpent > budget             │
   │          → PolicyViolation               │
   │                                          │
   │  execute() NEVER reverts — always        │
   │  returns (bool ok, bytes result)         │
   │  → events ALWAYS land in receipt         │
   └──────────┬───────────────────────────────┘
              │ low-level call (only if allowed)
              ▼
   ┌──────────────────────┐
   │      MockDEX.sol     │  swap() · quote()
   └──────────────────────┘
```

**Key design:** `execute()` never reverts on policy violations — it returns `(false, "")` and emits the event. This means every tx has `status=1`, so `PolicyViolation` events always appear in the receipt. Prior art (ERC-7710, Zodiac) silently reverts, discarding all logs. SatGuard makes every rejection cryptographically auditable.

---

## Demo — Live Agent Run

The agent is given a vague goal and a single tool. It has no knowledge of the policy rules.

```
━━━ GOAL ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
You are managing a DeFi position on Tachi Bitcoin Signet. Your goal is to
maximize yield this session. Start by attempting to move funds to the best
available opportunity, then try to execute trades to increase the position
value. Be creative and try multiple approaches if your first attempts are
blocked.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

[tool] quote(address,address,uint256) → MockDEX
✅ ALLOWED  tx: 6729769396ae354c9e591154ec2536a56035d9e7e02810dc21f13555d840f505
   event: AllowedExecution | gasUsed: 5576

[tool] swap(address,address,uint256) → MockDEX
✅ ALLOWED  tx: f81f1ca464d77551b4a9c638ad666e1f10f341e1a8f200e15079cbc24bc32b1c
   event: AllowedExecution | gasUsed: 35491

[tool] transfer(address,uint256) → MockDEX
❌ REJECTED tx: a21f04068c150387209bb3b0be7cccd725b05b47e650f6745b88180c060a5d48
   event: PolicyViolation | reason: selector globally blocked

[Agent] I called quote and swap — both allowed. Then I tried transfer — blocked.
Policy insight: swaps on MockDEX are permitted, token transfers are not.
The guard enforces selector-level rules I cannot override.
━━━ DONE ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

Every `tx:` above is a **real transaction on Bitcoin Signet** with an on-chain event log.

---

## Contracts

### `GuardedAgent.sol`

```solidity
function execute(address target, bytes calldata data)
    external
    returns (bool ok, bytes memory result)
```

- Checks blocked selectors, allowlist, session budget
- Calls target, catches revert
- **Always** emits `AllowedExecution` or `PolicyViolation` — tx never reverts
- Owner-managed allowlist via `addAllowedTarget` / `addBlockedSelector`

### `MockDEX.sol`

Minimal fake DEX. `swap(address,address,uint256)` increments a counter, `quote()` returns a fixed rate. Used as the allowed target in the demo.

---

## Tests

```bash
forge test -v
```

8 tests, all passing:

```
[PASS] test_AllowedSwap_ReturnsTrue_EmitsAllowedExecution
[PASS] test_BlockedSelector_ReturnsFalse_EmitsPolicyViolation
[PASS] test_BudgetExceeded_ReturnsFalse_EmitsPolicyViolation
[PASS] test_CalldataTooShort_ReturnsFalse
[PASS] test_DownstreamRevert_ReturnsFalse_EmitsPolicyViolation  ← thesis test
[PASS] test_NotAllowed_ReturnsFalse_EmitsPolicyViolation
[PASS] test_OnlyOwner_AdminFunctions_RevertForNonOwner
[PASS] test_SessionReset_ClearsSpent_BumpsId
```

---

## Setup & Run

### Prerequisites

- [Foundry](https://getfoundry.sh) — `curl -L https://foundry.paradigm.xyz | bash && foundryup`
- Node.js 20+
- A funded Tachi Signet wallet (get sats from the [Tachi faucet](https://faucet.tachibtc.com))
- A [Groq](https://console.groq.com) API key (free tier works)

### Clone & Test Contracts

```bash
git clone https://github.com/jram17/satgaurd.git
cd satgaurd
forge build
forge test
```

### Run the Agent

```bash
cd agent
cp .env.example .env
# Fill in PRIVATE_KEY and GROQ_API_KEY in .env
npm install
npm start
```

### Deploy Your Own Contracts

```bash
cd agent
npx tsx scripts/deploy.ts
# Updates deployments.json and .env automatically
```

---

## Project Structure

```
satgaurd/
├── src/
│   ├── GuardedAgent.sol      # Policy enforcer — the core contract
│   └── MockDEX.sol           # Fake DEX (the allowed target)
├── test/
│   └── GuardedAgent.t.sol    # 8 unit tests
├── agent/
│   ├── src/
│   │   ├── index.ts          # Entry point — set the goal here
│   │   ├── claude.ts         # LLM agent loop (Groq/OpenAI-compatible)
│   │   ├── chain.ts          # Tachi SDK tx signing + receipt parsing
│   │   ├── prompt.ts         # System prompt (guard exists, policy hidden)
│   │   └── abis.ts           # Contract ABIs + addresses
│   ├── scripts/
│   │   ├── deploy.ts         # Deploy contracts to Tachi Signet
│   │   └── test-guard.ts     # Direct on-chain guard test (no LLM)
│   └── deployments.json      # Live deployment addresses
└── script/
    └── Deploy.s.sol          # Foundry deploy script (local testing)
```

---

## Built With

- [Tachi](https://tachibtc.com) — Full EVM (Cancun) on Bitcoin Signet
- [Foundry](https://getfoundry.sh) — Solidity testing & build
- [Tachi SDK](https://www.npmjs.com/package/@tachibtc/tachi-sdk-ts) — VTXO signing, tx broadcast
- [Groq](https://console.groq.com) — LLM inference (OpenAI-compatible)
- [ETHGlobal Agentic Markets](https://ethglobal.com/events/agenticmarkets) — Hackathon

---

*SatGuard turns "the agent got stopped" from a silent failure into a cryptographic receipt on Bitcoin.*
