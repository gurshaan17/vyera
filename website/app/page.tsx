import { Header } from "@/components/Header";
import { HeroStage } from "@/components/HeroStage";
import { HowItWorks } from "@/components/HowItWorks";
import { Closing, Engine, Principles } from "@/components/Sections";
import { Themes } from "@/components/Themes";

export default function Home() {
  return (
    <>
      <Header />
      <main id="main">
        <HeroStage />
        <HowItWorks />
        <Themes />
        <Principles />
        <Engine />
        <Closing />
      </main>
    </>
  );
}
