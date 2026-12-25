// The service a "not set up" reply is about, by its own logo in its own colours (M39b). The files
// and where each came from are in ../assets/logos/SOURCES.md. Pointing is part of this app, not a
// service, so it gets the pointer's own mark instead.

import type { Feature } from "../../core/setup.ts";
import gmail from "../assets/logos/gmail.svg";
import calendar from "../assets/logos/calendar.svg";
import slack from "../assets/logos/slack.svg";
import notion from "../assets/logos/notion.svg";
import linear from "../assets/logos/linear.svg";
import github from "../assets/logos/github.svg";
import { PointerIcon } from "./icons.tsx";

export const LOGOS: Readonly<Record<Exclude<Feature, "pointing">, string>> = {
  gmail,
  calendar,
  email: gmail,
  slack,
  notion,
  linear,
  github,
};

export function ServiceLogo({ feature }: { feature: Feature }): JSX.Element {
  if (feature === "pointing") return <PointerIcon />;
  // The sentence beside it names the service, so the picture is decoration to a screen reader.
  return <img className="service-logo" data-feature={feature} src={LOGOS[feature]} alt="" draggable={false} />;
}
