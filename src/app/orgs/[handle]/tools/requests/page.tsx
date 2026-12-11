import type { Metadata } from "next";

import { RequestsScreen } from "@/components/orgs/tools/RequestsScreen";
import { ToolsHeader } from "@/components/orgs/tools/tools-ui";
import { REQUEST_COPY } from "@/lib/events/request-copy";

import { ToolsFailed, ToolsPage } from "../frame";
import { loadOfficerClub, toolsPath } from "../load-officer-club";

/**
 * `/orgs/<handle>/tools/requests`: the club's join requests, to approve or
 * deny (Club tools, the club's view wave 2, C10), and since Dec 11, 2026
 * its events' requests to go (By request events, design 4.4): "Requests."
 * The owner and officers only (`loadOfficerClub`); the lists themselves
 * come from the officer-only routes, so names and photos never reach anyone
 * else. The `event_request` notice opens this page.
 */
export const metadata: Metadata = {
  title: "Requests · Vibe",
  robots: { index: false },
};

type Props = { params: Promise<{ handle: string }> };

export default async function ClubRequestsPage({ params }: Props) {
  const { handle } = await params;
  const loaded = await loadOfficerClub(handle, "requests");
  if (loaded.status !== "ok") return <ToolsFailed />;
  const { club } = loaded;

  return (
    <ToolsPage viewerId={loaded.userId}>
      <ToolsHeader
        backHref={toolsPath(club.handle)}
        backLabel="Club tools"
        title={REQUEST_COPY.sheetTitle}
        club={club}
        sub={REQUEST_COPY.toolsSub}
      />
      <RequestsScreen club={club} />
    </ToolsPage>
  );
}
