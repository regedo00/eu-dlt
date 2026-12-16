const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OPEN = new Set(["draft", "needs_review"]);

export type DeleteDraftCall =
  | { error: string }
  | { rpc: "admin_delete_draft"; args: { claim_id: string } };

export type DraftRecord = {
  id: string;
  reviewStatus: string;
  entityId: string | null;
  otherEntityId: string | null;
};

export type DraftLink = {
  claimId: string;
  sourceId: string;
};

export type DraftSource = {
  id: string;
  url: string;
  reviewStatus: string;
};

export type DraftEntity = {
  id: string;
};

export type DraftWorld = {
  claims: DraftRecord[];
  links: DraftLink[];
  sources: DraftSource[];
  entities: DraftEntity[];
};

export type DraftRemoval = {
  removed: boolean;
  world: DraftWorld;
  freedUrls: string[];
};

export function draftDeleteName(title: string, url: string): string {
  const name = title.trim();
  if (name !== "") return name;
  return url.trim();
}

export function deleteDraftCall(claimId: string, reviewStatus: string): DeleteDraftCall {
  const id = claimId.trim();
  if (!UUID.test(id)) return { error: "This claim was not found." };
  if (reviewStatus === "approved") return { error: "An approved claim is not deleted." };
  if (!OPEN.has(reviewStatus)) return { error: "This claim is not an open draft." };
  return { rpc: "admin_delete_draft", args: { claim_id: id } };
}

function copyWorld(world: DraftWorld): DraftWorld {
  return {
    claims: world.claims.map((claim) => ({ ...claim })),
    links: world.links.map((link) => ({ ...link })),
    sources: world.sources.map((source) => ({ ...source })),
    entities: world.entities.map((entity) => ({ ...entity })),
  };
}

export function applyDraftDelete(
  world: DraftWorld,
  input: { claimId: string; confirmed: boolean },
): DraftRemoval {
  if (!input.confirmed) {
    return { removed: false, world: copyWorld(world), freedUrls: [] };
  }

  const claim = world.claims.find((row) => row.id === input.claimId);
  if (!claim || !OPEN.has(claim.reviewStatus)) {
    return { removed: false, world: copyWorld(world), freedUrls: [] };
  }

  const links = world.links.filter((link) => link.claimId !== claim.id);
  const removedSourceIds = new Set(
    world.links
      .filter((link) => link.claimId === claim.id)
      .map((link) => link.sourceId)
      .filter((sourceId) => !links.some((link) => link.sourceId === sourceId)),
  );
  const freedUrls: string[] = [];
  const sources = world.sources.filter((source) => {
    if (!removedSourceIds.has(source.id)) return true;
    if (!OPEN.has(source.reviewStatus)) return true;
    freedUrls.push(source.url);
    return false;
  });

  return {
    removed: true,
    freedUrls,
    world: {
      claims: world.claims.filter((row) => row.id !== claim.id).map((row) => ({ ...row })),
      links: links.map((link) => ({ ...link })),
      sources: sources.map((source) => ({ ...source })),
      entities: world.entities.map((entity) => ({ ...entity })),
    },
  };
}
