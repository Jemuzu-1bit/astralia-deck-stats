// Printings sourced from the Astralia Chronicles card catalogue.
export const officialPrintingBaseIds = new Map([
  ["ks_01_001_pr", "dcs_01_001ex"],
  ["ks_01_002_pr", "dcs_02_002ex"],
  ["ks_01_003_pr", "dcs_03_002ex"],
  ["ks_01_004_pr", "dcs04001ex"],
  ["ks_01_005_pr", "dcs05001ex"],
  ["ks_01_006_pr", "dcs_01_002ex"],
  ["ks_01_007_pr", "dcs_02_001ex"],
  ["ks_01_008_pr", "dcs_03_001ex"],
  ["ks_01_009_pr", "dcs04005ex"],
  ["ks_01_010_pr", "dcs05004ex"],
  ["ks_01_011_pr", "dcs06001n"],
  ["ks_02_001_pr", "aor_01_002_ex"],
  ["ks_02_002_pr", "aor_02_002_ex"],
  ["ks_02_003_pr", "aor_03_002_ex"],
  ["ks_02_004_pr", "aor_04_002_ex"],
  ["ks_02_005_pr", "aor_05_002_ex"],
  ["ks_02_006_pr", "aor_01_001_ex"],
  ["ks_02_007_pr", "aor_02_001_ex"],
  ["ks_02_008_pr", "aor_03_001_ex"],
  ["ks_02_010_pr", "aor_05_001_ex"],
  ["sg_01_001_ssr", "dcs_01_001ex"],
  ["sg_01_002_ssr", "dcs_01_014n"],
  ["sg_01_003_ssr", "dcs_01_027n"],
  ["sg_01_004_ssr", "dcs04002ex"],
  ["sg_01_005_ssr", "dcs04027n"],
  ["sg_01_006_ssr", "dcs04029n"],
  ["sp_01_001_pr", "dcs05033n"],
  ["sp_01_002_pr", "dcs04017n"],
  ["sp_01_003_pr", "dcs_01_015n"],
  ["sp_01_004_pr", "dcs_02_015n"],
  ["sp_01_005_pr", "dcs_03_018n"],
  ["sp_01_006_pr", "dcs_01_038n"],
  ["sp_01_007_pr", "dcs_03_022n"],
  ["sp_01_008_pr", "dcs05032n"],
  ["sd_06_014_n", "dcs_01_022n"],
  ["sd_07_020_n", "dcs_02_038n"],
  ["sd_08_009_n", "dcs_03_020n"],
  ["sd_09_018_n", "dcs04022n"],
  ["sd_10_022_n", "dcs05031n"],
  ["gf_01_001_pr", "dcs06001n"],
]);

const standardPrintIds = new Map([
  ["dcs01015sr", "dcs_01_015n"],
  ["dcs01017p", "dcs_01_017n"],
  ["dcs01036p", "dcs_01_036n"],
  ["dcs02018p", "dcs_02_018n"],
  ["dcs02033sr", "dcs_02_033n"],
  ["dcs02035p", "dcs_02_035n"],
  ["dcs03016p", "dcs_03_016n"],
  ["dcs03025sr", "dcs_03_025n"],
  ["dcs03037p", "dcs_03_037n"],
  ["dcs04013p", "dcs04013n"],
  ["dcs04015sr", "dcs04015n"],
  ["dcs04035p", "dcs04035n"],
  ["dcs05015p", "dcs05015n"],
  ["dcs05021sr", "dcs05021n"],
  ["dcs05035p", "dcs05035n"],
  ["ks_02_009_pr", "aor_04_001_ex"],
  ["ls_01_001_ssr", "dcs_01_023n"],
  ["ls_01_002_ssr", "dcs_01_024n"],
  ["ls_01_003_ssr", "dcs_02_037n"],
  ["ls_01_004_ssr", "dcs_03_019n"],
  ["ls_01_005_ssr", "dcs04024n"],
  ["ls_01_006_ssr", "dcs05014n"],
  ["ls_01_007_ssr", "dcs05028n"],
]);

export function getCardPrintingGroup(cardOrId) {
  const id = (typeof cardOrId === "string" ? cardOrId : cardOrId.id).trim().toLowerCase();
  return standardPrintIds.get(id) ?? officialPrintingBaseIds.get(id) ?? id;
}

/** APX A and B appear separately in the builder and share the same deck limit. */
export function getCardIdentity(cardOrId) {
  return getCardPrintingGroup(cardOrId).replace(/^(apx_[^_]+_[^_]+)_[ab](_n)$/, "$1_a$2");
}
