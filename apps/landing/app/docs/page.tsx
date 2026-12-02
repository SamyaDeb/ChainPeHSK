import type { Metadata } from "next";
import DocView from "@/components/docs/DocView";
import { PAGES, renderDoc } from "@/lib/docs";

const doc = renderDoc(PAGES[0]!);
export const metadata: Metadata = { title: { absolute: "Developer docs · ChainPe" }, description: doc.description };

export default function DocsHome() {
  return <DocView doc={doc} />;
}
