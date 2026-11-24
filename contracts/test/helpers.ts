import { ethers } from "hardhat";
import type { TypedDataDomain } from "ethers";
import type { HardhatEthersSigner as Signer } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { deployErc8004 } from "../scripts/lib/deployErc8004";
import type {
  IdentityRegistryUpgradeable,
  MandateRegistry,
  MockUSDC,
  ReceiptRegistry,
  ReputationRegistryUpgradeable,
} from "../typechain-types";

// EIP-712 types, docs/DATA-FORMATS.md §2–5 (also in packages/core/src/eip712.ts).
export const TYPES = {
  OpenMandate: [
    { name: "principal", type: "address" },
    { name: "agentKey", type: "address" },
    { name: "guardian", type: "address" },
    { name: "payer", type: "address" },
    { name: "paymentChainId", type: "uint256" },
    { name: "token", type: "address" },
    { name: "budget", type: "uint256" },
    { name: "maxPerPayment", type: "uint256" },
    { name: "approvalThreshold", type: "uint256" },
    { name: "allowedPayeeAgentIds", type: "uint256[]" },
    { name: "minReputation", type: "uint16" },
    { name: "validAfter", type: "uint64" },
    { name: "validUntil", type: "uint64" },
    { name: "maxPayments", type: "uint32" },
    { name: "salt", type: "bytes32" },
  ],
  ClosedMandate: [
    { name: "mandateId", type: "bytes32" },
    { name: "checkoutHash", type: "bytes32" },
    { name: "payeeAgentId", type: "uint256" },
    { name: "maxAmount", type: "uint256" },
    { name: "expiresAt", type: "uint64" },
    { name: "nonce", type: "bytes32" },
  ],
  Approval: [
    { name: "mandateId", type: "bytes32" },
    { name: "checkoutHash", type: "bytes32" },
    { name: "payTo", type: "address" },
    { name: "payer", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "authNonce", type: "bytes32" },
  ],
  Checkout: [
    { name: "sellerAgentId", type: "uint256" },
    { name: "payTo", type: "address" },
    { name: "flowId", type: "string" },
    { name: "paymentRequestId", type: "string" },
    { name: "merchantName", type: "string" },
    { name: "priceUsdMicros", type: "uint256" },
    { name: "paymentChainId", type: "uint256" },
    { name: "token", type: "address" },
    { name: "requestHash", type: "bytes32" },
    { name: "expiresAt", type: "uint64" },
  ],
  Receipt: [
    { name: "rail", type: "uint8" },
    { name: "reservationKey", type: "bytes32" },
    { name: "mandateId", type: "bytes32" },
    { name: "checkoutHash", type: "bytes32" },
    { name: "paymentRequestIdHash", type: "bytes32" },
    { name: "flowIdHash", type: "bytes32" },
    { name: "cartHash", type: "bytes32" },
    { name: "paymentHash", type: "bytes32" },
    { name: "paymentChainId", type: "uint256" },
    { name: "paymentTxHash", type: "bytes32" },
    { name: "payer", type: "address" },
    { name: "payTo", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "deliveryHash", type: "bytes32" },
    { name: "hspStatus", type: "uint8" },
    { name: "issuedAt", type: "uint64" },
  ],
  Delivery: [
    { name: "checkoutHash", type: "bytes32" },
    { name: "deliveryHash", type: "bytes32" },
  ],
  Dispute: [
    { name: "receiptHash", type: "bytes32" },
    { name: "reasonHash", type: "bytes32" },
  ],
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
  CancelAuthorization: [
    { name: "authorizer", type: "address" },
    { name: "nonce", type: "bytes32" },
  ],
  AgentWalletSet: [
    { name: "agentId", type: "uint256" },
    { name: "newWallet", type: "address" },
    { name: "owner", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export type T = keyof typeof TYPES;

export async function sign(signer: Signer, domain: TypedDataDomain, type: T, value: Record<string, unknown>): Promise<string> {
  return signer.signTypedData(domain, { [type]: TYPES[type] as unknown as { name: string; type: string }[] }, value);
}

export const rand32 = (): string => ethers.hexlify(ethers.randomBytes(32));
export const USDC = (n: number): bigint => BigInt(Math.round(n * 1e6));

export async function deployFixture() {
  const [deployer, principal, agentKey, guardian, payer, seller1, seller2, other, relayer] = await ethers.getSigners();
  const { identityRegistry, reputationRegistry } = await deployErc8004();
  const identity = (await ethers.getContractAt("IdentityRegistryUpgradeable", identityRegistry)) as unknown as IdentityRegistryUpgradeable;
  const reputation = (await ethers.getContractAt(
    "ReputationRegistryUpgradeable",
    reputationRegistry,
  )) as unknown as ReputationRegistryUpgradeable;

  const mandates = (await (await ethers.getContractFactory("MandateRegistry")).deploy(identityRegistry)) as unknown as MandateRegistry;
  const receipts = (await (await ethers.getContractFactory("ReceiptRegistry")).deploy(
    await mandates.getAddress(),
  )) as unknown as ReceiptRegistry;
  const MockUSDCF = await ethers.getContractFactory("MockUSDC");
  const usdc = (await MockUSDCF.deploy("USDC", "2", "USDC")) as unknown as MockUSDC;
  const bridged = (await MockUSDCF.deploy("Bridged USDC", "2", "USDC.e")) as unknown as MockUSDC;

  // sellers register on ERC-8004; agentWallet defaults to msg.sender (= the seller key)
  await (await identity.connect(seller1)["register(string)"]("https://seller1.example/.well-known/agent-registration.json")).wait();
  await (await identity.connect(seller2)["register(string)"]("https://seller2.example/.well-known/agent-registration.json")).wait();
  const seller1Id = 0n;
  const seller2Id = 1n;

  const chainId = (await ethers.provider.getNetwork()).chainId;
  const mDomain: TypedDataDomain = { name: "ChainPe MandateRegistry", version: "1", chainId, verifyingContract: await mandates.getAddress() };
  const rDomain: TypedDataDomain = { name: "ChainPe ReceiptRegistry", version: "1", chainId, verifyingContract: await receipts.getAddress() };

  return {
    deployer, principal, agentKey, guardian, payer, seller1, seller2, other, relayer,
    identity, reputation, mandates, receipts, usdc, bridged, seller1Id, seller2Id, chainId, mDomain, rDomain,
  };
}

export type Fx = Awaited<ReturnType<typeof deployFixture>>;

export async function openMandate(fx: Fx, overrides: Record<string, unknown> = {}) {
  const now = BigInt(await time.latest());
  return {
    principal: fx.principal.address,
    agentKey: fx.agentKey.address,
    guardian: fx.guardian.address,
    payer: fx.payer.address,
    paymentChainId: 84532n,
    token: await fx.usdc.getAddress(),
    budget: USDC(5),
    maxPerPayment: USDC(2),
    approvalThreshold: USDC(1),
    allowedPayeeAgentIds: [fx.seller1Id, fx.seller2Id],
    minReputation: 0,
    validAfter: now - 10n,
    validUntil: now + 86_400n * 7n,
    maxPayments: 0,
    salt: rand32(),
    ...overrides,
  };
}

export async function registerMandate(fx: Fx, overrides: Record<string, unknown> = {}) {
  const m = await openMandate(fx, overrides);
  const sig = await sign(fx.principal, fx.mDomain, "OpenMandate", m);
  await (await fx.mandates.register(m, sig)).wait();
  const mandateId = await fx.mandates.hashOpenMandate(m);
  return { m, mandateId };
}

export interface ReserveArgs {
  mandateId: string;
  payeeAgentId?: bigint;
  amount?: bigint;
  maxAmount?: bigint;
  payTo?: string;
  authNonce?: string;
  validBefore?: bigint;
  cartHash?: string;
  checkoutHash?: string;
  closedNonce?: string;
  expiresAt?: bigint;
  approvalSigner?: Signer | null;
  agentSigner?: Signer;
}

/** Builds + signs a closed mandate and returns reserve() args. */
export async function reserveArgs(fx: Fx, a: ReserveArgs) {
  const now = BigInt(await time.latest());
  const amount = a.amount ?? USDC(0.5);
  const payeeAgentId = a.payeeAgentId ?? fx.seller1Id;
  const payTo = a.payTo ?? (payeeAgentId === fx.seller1Id ? fx.seller1.address : fx.seller2.address);
  const authNonce = a.authNonce ?? rand32();
  const validBefore = a.validBefore ?? now + 3600n;
  const cartHash = a.cartHash ?? rand32();
  const c = {
    mandateId: a.mandateId,
    checkoutHash: a.checkoutHash ?? rand32(),
    payeeAgentId,
    maxAmount: a.maxAmount ?? amount,
    expiresAt: a.expiresAt ?? now + 900n,
    nonce: a.closedNonce ?? rand32(),
  };
  const agentSig = await sign(a.agentSigner ?? fx.agentKey, fx.mDomain, "ClosedMandate", c);
  let approvalSig = "0x";
  if (a.approvalSigner) {
    approvalSig = await sign(a.approvalSigner, fx.mDomain, "Approval", {
      mandateId: a.mandateId,
      checkoutHash: c.checkoutHash,
      payTo,
      payer: fx.payer.address,
      amount,
      authNonce,
    });
  }
  return { c, agentSig, amount, payTo, authNonce, validBefore, cartHash, approvalSig };
}

export async function doReserve(fx: Fx, a: ReserveArgs) {
  const r = await reserveArgs(fx, a);
  const tx = await fx.mandates
    .connect(fx.guardian)
    .reserve(a.mandateId, r.c, r.agentSig, r.amount, r.payTo, r.authNonce, r.validBefore, r.cartHash, r.approvalSig);
  await tx.wait();
  const key = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32", "bytes32"], [a.mandateId, r.c.checkoutHash, r.authNonce]));
  return { ...r, key };
}

export function callReserve(fx: Fx, mandateId: string, r: Awaited<ReturnType<typeof reserveArgs>>, from: Signer = fx.guardian) {
  return fx.mandates
    .connect(from)
    .reserve(mandateId, r.c, r.agentSig, r.amount, r.payTo, r.authNonce, r.validBefore, r.cartHash, r.approvalSig);
}
