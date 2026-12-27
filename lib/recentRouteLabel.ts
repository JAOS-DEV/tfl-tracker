export function formatRecentRouteLabel(
  routeId: string,
  routeName: string,
): string {
  const trimmedId = routeId.trim();
  const trimmedName = routeName.trim();

  if (!trimmedName || trimmedName.toLowerCase() === trimmedId.toLowerCase()) {
    return trimmedId;
  }

  return `${trimmedId} · ${trimmedName}`;
}
