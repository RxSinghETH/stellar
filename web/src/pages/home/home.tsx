import { Costs } from "./costs.tsx";
import { Hero } from "./hero.tsx";
import { Refusals } from "./refusals.tsx";
import { Timeline } from "./timeline.tsx";
import { Verify } from "./verify.tsx";

export function Home() {
  return (
    <>
      <Hero />
      <div className="page home">
        <Timeline />
        <Costs />
        <Refusals />
        <Verify />
      </div>
    </>
  );
}
