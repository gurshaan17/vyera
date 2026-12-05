import { Header } from "@/components/Header";

export default function Home() {
  return (
    <>
      <Header />
      <main id="main" style={{ minHeight: "200vh", paddingTop: "40vh", textAlign: "center" }}>
        <h1>Your agent is the editor.</h1>
      </main>
    </>
  );
}
