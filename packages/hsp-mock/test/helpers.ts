import { newCheckoutId } from "@chainpe/core";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { getAddress, type Address } from "viem";

export const BASE_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const SEPOLIA_USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
export const SELLER: Address = getAddress("0x0000000000000000000000000000000000000077");

export function cart(o: {
  id?: string;
  value?: string;
  label?: string;
  items?: { label: string; value: string; currency?: string }[] | null;
  network?: "base-sepolia" | "sepolia";
  expiryMs?: number;
  modifiers?: unknown[];
  extraMethods?: unknown[];
} = {}) {
  const value = o.value ?? "0.01";
  const network = o.network ?? "base-sepolia";
  const items = o.items === null ? undefined : (o.items ?? [{ label: o.label ?? "영한 번역 · seller agentId 1", value }]);
  return {
    contents: {
      id: `order-${Math.random().toString(16).slice(2)}`,
      user_cart_confirmation_required: false,
      cart_expiry: new Date(o.expiryMs ?? Date.now() + 15 * 60_000).toISOString(),
      merchant_name: "ignored",
      payment_request: {
        method_data: [
          {
            supported_methods: "https://www.x402.org/",
            data: {
              x402Version: 2,
              network,
              chain_id: network === "sepolia" ? 11155111 : 84532,
              contract_address: network === "sepolia" ? SEPOLIA_USDC : BASE_USDC,
              pay_to: "0x000000000000000000000000000000000000dEaD",
              coin: "USDC",
            },
          },
          ...(o.extraMethods ?? []),
        ],
        details: {
          id: o.id ?? newCheckoutId(),
          ...(items ? { display_items: items.map((i) => ({ label: i.label, amount: { currency: i.currency ?? "USD", value: i.value } })) } : {}),
          total: { label: "Total", amount: { currency: "USD", value } },
          ...(o.modifiers ? { modifiers: o.modifiers } : {}),
        },
      },
    },
  };
}

export function newPayer() {
  return privateKeyToAccount(generatePrivateKey());
}

/** Sign HSP's eip712 exactly as returned (chainId hex → bigint only for viem's TS types; same digest). */
export async function signEip712(acct: ReturnType<typeof newPayer>, eip712: Record<string, any>) {
  const types = { ...eip712.types };
  delete types.EIP712Domain;
  return acct.signTypedData({
    domain: { ...eip712.domain, chainId: BigInt(eip712.domain.chainId) },
    types,
    primaryType: eip712.primaryType,
    message: eip712.message,
  } as any);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
