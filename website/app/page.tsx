import { Header } from "@/components/Header";
import { HeroStage } from "@/components/HeroStage";
import { HowItWorks } from "@/components/HowItWorks";
import { Themes } from "@/components/Themes";

export default function Home() {
  return (
    <>
      <Header />
      <main id="main">
        <HeroStage />
        <HowItWorks />
        <Themes />
      </main>
    </>
  );
}
