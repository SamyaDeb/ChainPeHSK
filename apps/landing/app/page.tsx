import Hero from "@/components/sections/Hero";
import Trusted from "@/components/sections/Trusted";
import EasyToUse from "@/components/sections/EasyToUse";
import Rewards from "@/components/sections/Rewards";
import Secure from "@/components/sections/Secure";
import Collect from "@/components/sections/Collect";
import Cta from "@/components/sections/Cta";
import Footer from "@/components/sections/Footer";
import Motion from "@/components/Motion";

export default function Home() {
  return (
    <div
      style={{
        width: "100%",
        boxSizing: "border-box",
        border: "4px solid #DCDFE3",
        borderRadius: "28px",
        overflow: "hidden",
        background: "#FDFDFF",
        fontFamily: "var(--font-urbanist), system-ui, sans-serif",
        color: "#16171B",
      }}
    >
      <Hero />
      <Trusted />
      <EasyToUse />
      <Rewards />
      <Secure />
      <Collect />
      <Cta />
      <Footer />
      <Motion />
    </div>
  );
}
