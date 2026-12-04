import { ScrollActivity } from "../components/scroll-activity";
import { ThemeLab } from "../components/theme-lab";

export function Footer() {
  return (
    <>
      <ScrollActivity />
      {import.meta.env.DEV ? <ThemeLab /> : null}
    </>
  );
}
