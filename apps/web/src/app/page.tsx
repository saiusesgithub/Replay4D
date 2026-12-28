import { loadSyntheticIntersectionFixture } from "@replay4d/contracts/fixtures";
import { FoundationShell } from "@/components/FoundationShell";

export default function HomePage() {
  const fixture = loadSyntheticIntersectionFixture();
  return <FoundationShell initialFixture={fixture} />;
}
