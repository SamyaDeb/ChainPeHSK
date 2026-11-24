/**
 * Registers the three ChainPe seller agents on ERC-8004 (idempotent):
 *   owner (deployer / operator) calls register(agentURI) → setAgentWallet(agentId, sellerWallet, deadline, proof)
 *   where the proof is the seller wallet's EIP-712 AgentWalletSet signature. pay_to is later resolved from
 *   getAgentWallet(agentId), so the seller wallet = the key that signs checkouts and receives payments.
 *
 * Seller wallet keys: SELLER_KR_DATA_KEY / SELLER_TRANSLATE_KEY / SELLER_SANCTIONS_KEY. On local networks they
 * default to Hardhat accounts #5–#7. Agent URIs: ${SELLER_BASE_URL}/<slug>/.well-known/agent-registration.json.
 *
 *   npx hardhat run scripts/register-sellers.ts --network localhost
 */
import { ethers } from "hardhat";
import type { Signer } from "ethers";
import { resolveNetwork, load, save, hasCode, type SellerRecord } from "./lib/deployments";
import { isLocalRpc } from "./lib/guard";

export const SELLERS = [
  { slug: "kr-market-data", name: "KR Market Data Agent", env: "SELLER_KR_DATA_KEY", localIndex: 5 },
  { slug: "translate-en-kr", name: "EN→KR Translation Agent", env: "SELLER_TRANSLATE_KEY", localIndex: 6 },
  { slug: "sanctions-screen", name: "Sanctions Screening Agent", env: "SELLER_SANCTIONS_KEY", localIndex: 7 },
] as const;

export async function main(): Promise<void> {
  const { hsk, file } = resolveNetwork();
  // Phase 3 review fix (ADR-009 A1): this script sends raw ethers txs — LOCAL ONLY. Public chains use the guarded root
  // script `npm run register:testnet` (scripts/register-sellers.ts: TxSender, chain-id allowlist, spend cap, depth).
  if (hsk !== "local" || !isLocalRpc()) throw new Error("contracts/scripts/register-sellers.ts is local-only; use `npm run register:testnet` for public chains");
  const d = await load(file, hsk);
  const identityAddr = d.contracts.IdentityRegistry?.address;
  if (!(await hasCode(identityAddr))) throw new Error(`IdentityRegistry not deployed on ${d.network}; run deploy.ts first`);
  const identity = await ethers.getContractAt("IdentityRegistryUpgradeable", identityAddr!);
  const signers = await ethers.getSigners();
  const owner = signers[0]!;
  const baseUrl = (process.env.SELLER_BASE_URL ?? "https://sellers.chainpe.local").replace(/\/$/, "");
  const chainId = (await ethers.provider.getNetwork()).chainId;
  const domain = { name: "ERC8004IdentityRegistry", version: "1", chainId, verifyingContract: identityAddr! };
  const types = {
    AgentWalletSet: [
      { name: "agentId", type: "uint256" },
      { name: "newWallet", type: "address" },
      { name: "owner", type: "address" },
      { name: "deadline", type: "uint256" },
    ],
  };

  for (const s of SELLERS) {
    let wallet: Pick<Signer, "getAddress" | "signTypedData">;
    const key = process.env[s.env];
    if (key) wallet = new ethers.Wallet(key, ethers.provider);
    else if (hsk === "local") wallet = signers[s.localIndex]!;
    else throw new Error(`${s.env} is required on ${d.network}`);
    const walletAddr = await wallet.getAddress();
    const agentURI = `${baseUrl}/${s.slug}/.well-known/agent-registration.json`;

    let rec: SellerRecord | undefined = d.sellers[s.slug];
    if (rec) {
      const exists = await identity.ownerOf(rec.agentId).then(() => true, () => false);
      if (!exists) rec = undefined;
    }
    if (!rec) {
      const tx = await identity.connect(owner)["register(string)"](agentURI);
      const rcpt = await tx.wait();
      const ev = rcpt!.logs
        .map((l) => { try { return identity.interface.parseLog(l); } catch { return null; } })
        .find((e) => e?.name === "Registered");
      if (!ev) throw new Error("Registered event not found");
      rec = { agentId: ev.args.agentId.toString(), owner: owner.address, agentWallet: owner.address, agentURI };
      d.sellers[s.slug] = rec;
      save(file, d);
      console.log(`  + ${s.slug.padEnd(17)} agentId ${rec.agentId} registered`);
    }

    if ((await identity.tokenURI(rec.agentId)) !== agentURI) {
      await (await identity.connect(owner).setAgentURI(rec.agentId, agentURI)).wait();
      rec.agentURI = agentURI;
    }

    const current = await identity.getAgentWallet(rec.agentId);
    if (current.toLowerCase() !== walletAddr.toLowerCase()) {
      const block = await ethers.provider.getBlock("latest");
      const deadline = BigInt(block!.timestamp) + 240n; // contract caps deadline at now + 5 min
      const sig = await wallet.signTypedData(domain, types, {
        agentId: rec.agentId, newWallet: walletAddr, owner: owner.address, deadline,
      });
      await (await identity.connect(owner).setAgentWallet(rec.agentId, walletAddr, deadline, sig)).wait();
      console.log(`  ~ ${s.slug.padEnd(17)} agentWallet → ${walletAddr}`);
    } else {
      console.log(`  ✓ ${s.slug.padEnd(17)} agentId ${rec.agentId}, agentWallet ${walletAddr} (unchanged)`);
    }
    rec.agentWallet = walletAddr;
    save(file, d);
  }
  console.log("Sellers registered.");
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
