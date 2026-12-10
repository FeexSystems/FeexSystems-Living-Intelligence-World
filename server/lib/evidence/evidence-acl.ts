export function evidenceWhereForTenant(tenantKey: string | null | undefined) {
  if (!tenantKey) {
    // Anonymous: GLOBAL evidence only
    return { scope: 'GLOBAL' as const };
  }

  // Authenticated tenant: GLOBAL + own TENANT evidence
  return {
    OR: [
      { scope: 'GLOBAL' as const },
      { scope: 'TENANT' as const, tenantKey },
    ],
  };
}
