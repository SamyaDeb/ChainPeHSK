// The package is a wasm-bindgen `nodejs` target: CommonJS that synchronously
// reads + instantiates dkls-wasm-ll-node_bg.wasm at require() time.
// No async init() call is needed in Node (unlike the -ll-web build).
// Import the CJS default and re-export, so ESM named-import interop is not relied on.
import dkls from "@silencelaboratories/dkls-wasm-ll-node";
import type * as T from "@silencelaboratories/dkls-wasm-ll-node";

export const KeygenSession = dkls.KeygenSession as typeof T.KeygenSession;
export const SignSession = dkls.SignSession as typeof T.SignSession;
export const Keyshare = dkls.Keyshare as typeof T.Keyshare;
export const Message = dkls.Message as typeof T.Message;
export type KeygenSession = T.KeygenSession;
export type SignSession = T.SignSession;
export type Keyshare = T.Keyshare;
export type Message = T.Message;
