# Revocation demo (Celo Sepolia, free test funds)

This is a real run on Celo Sepolia with a fresh throwaway Altana wallet, done on 6 Dec 2026 (UTC 23:05).
Wallet: `0x436F05Afb76766B787Dc43a847fE51015095975E`. The session key was granted one allowed contract
(the Sepolia USDC token) and a 0.2 S-CELO per day spend limit for fees, expiring in 24 hours.
Script: `scripts/revocation-demo.ts`. Nothing here touches mainnet or real money.

| Step | What happened | Result | Evidence |
| ---- | ------------- | ------ | -------- |
| 0 | Owner grants the session key (allowlist, daily cap, expiry) | granted | [tx 0x59dcecd9...f804](https://celo-sepolia.blockscout.com/tx/0x59dcecd930b4ba9606cfe12196223ef5d0c1f31dd6a589130812e299f882f804) |
| A | Session key calls the allowed contract (USDC `approve` of 0) | succeeded | [tx 0x2939f457...cc6a](https://celo-sepolia.blockscout.com/tx/0x2939f4579b96958b070ca5e856526ba6b18e2e37de095001b134f9faee13cc6a) |
| B | Session key calls an address outside the allowlist | rejected: "This session key is not allowed to make this call" | no transaction |
| 1 | Owner revokes the session (`client.revokeSession`) | revoked | [tx 0xb9beb39c...b247](https://celo-sepolia.blockscout.com/tx/0xb9beb39c392bede468cc5c6af0032dc0ccd3c411dda3050b025b5ab46bfeb247) |
| C | Session key repeats the allowed call from step A | rejected: "Key hash ... is unknown" | no transaction |

Honest limits: the rejections in B and C are the error messages returned by the Altana SDK and relay when the
call was submitted. This run does not show a raw onchain revert for B or C, only the allowed call that went
through before revocation and the revoke transaction itself. The mainnet wallet in the main README is a separate wallet; this demo does not
revoke it.
