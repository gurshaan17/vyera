import { Avatar } from "@/components/Avatar";
import { Header } from "@/components/Header";
import { creators } from "@/lib/creators";

export default function Home() {
  return (
    <>
      <Header />
      <main
        id="main"
        style={{
          paddingTop: 100,
          display: "grid",
          gridTemplateColumns: "repeat(10, 120px)",
          gap: 20,
          justifyContent: "center",
        }}
      >
        {creators.map((c, i) => (
          <Avatar key={c.name} creator={c} talking={i % 3 === 0} />
        ))}
      </main>
    </>
  );
}
