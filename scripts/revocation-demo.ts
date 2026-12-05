/**
 * revocation-demo.ts: free Celo Sepolia demo of session limits and revocation with an Altana wallet.
 * Keys live in ./.demo/ (admin.key, session.key, session.json; gitignored, throwaway testnet keys).
 * Steps: 1 = session key makes an allowed call, then a call outside its allowlist;
 *        2 = the owner revokes the session (admin key);  3 = the session key tries the allowed call again.
 * Usage: npx tsx scripts/revocation-demo.ts 1|2|3     (the grant itself is src/provision.ts on Sepolia)
 */
import { createClient, signerFromPrivateKey, deserializeSession, CELO_SEPOLIA } from "@altananetwork/sdk";
import { readFileSync } from "node:fs";
import { encodeFunctionData, parseAbi } from "viem";
import { USDC_SEPOLIA } from "./src/config.js";
const admin = signerFromPrivateKey(readFileSync("./.demo/admin.key","utf8").trim() as any);
const skPk = readFileSync("./.demo/session.key","utf8").trim() as any;
const client = createClient({ chains: [CELO_SEPOLIA], agentIdentity: false });
const wallet = await client.createWallet({ signer: admin });
const session = deserializeSession(JSON.parse(readFileSync("./.demo/session.json","utf8")), signerFromPrivateKey(skPk));
const j=(x:any)=>JSON.stringify(x,(k,v)=>typeof v==='bigint'?v.toString():v);
const SPENDER="0x000000000000000000000000000000000000dEaD";
const approve0 = encodeFunctionData({abi:parseAbi(["function approve(address,uint256)"]),functionName:"approve",args:[SPENDER,0n]});
const step = process.argv[2];
async function tryExec(label:string, calls:any){
  try { const r:any = await client.execute({ session, calls } as any); console.log(label,'OK', r.transactionHash ?? j(r).slice(0,200)); }
  catch(e:any){ console.log(label,'REJECTED:', String(e?.shortMessage||e?.message||e).slice(0,300)); }
}
if (step==="1"){
  await tryExec("A allowed call (USDC approve 0) by session key", {to:USDC_SEPOLIA, data:approve0});
  await tryExec("B call to non-allowlisted address by session key", {to:SPENDER, data:"0x"});
}
if (step==="2"){
  try { const r:any = await client.revokeSession({ wallet, signer: admin, session } as any); console.log('REVOKED', r.status, r.transactionHash ?? j(r).slice(0,300)); }
  catch(e:any){ console.log('REVOKE ERR', String(e?.message||e).slice(0,500)); }
}
if (step==="3"){
  await tryExec("C allowed call after revoke", {to:USDC_SEPOLIA, data:approve0});
}
