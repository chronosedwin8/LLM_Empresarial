import { strToU8 } from "fflate";

export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (items: [string, string, string][]) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join("")}</Relationships>`;
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
const holder = (id: number, name: string, type: string, box: number[], text = "", locks = "") => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"${locks}/></p:cNvSpPr><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${box[0]}" y="${box[1]}"/><a:ext cx="${box[2]}" cy="${box[3]}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${text ? `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="es-CO"/><a:t>${text}</a:t></a:r></a:p></p:txBody>` : ""}</p:sp>`;
const CLR = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const BG = '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>';

/** Las notas del orador exigen un patrón propio, que la plantilla no trae. */
export const notesMaster = (theme: string): Record<string, string> => ({
  "ppt/notesMasters/notesMaster1.xml": `${HEAD}<p:notesMaster ${NS}><p:cSld>${BG}<p:spTree>${TREE}${holder(2, "Diapositiva", 'type="sldImg" idx="2"', [685800, 1143000, 5486400, 3086100], "", ' noRot="1" noChangeAspect="1"')}${holder(3, "Notas", 'type="body" sz="quarter" idx="3"', [685800, 4400550, 5486400, 3600450], "Notas")}</p:spTree></p:cSld>${CLR}<p:notesStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`,
  "ppt/notesMasters/_rels/notesMaster1.xml.rels": rels([["rId1", `${REL}/theme`, "../theme/theme9.xml"]]),
  "ppt/theme/theme9.xml": theme,
});

/** Plantilla mínima para una organización que no tiene la suya. */
export function baseParts(): Record<string, Uint8Array> {
  const color = (n: string, v: string) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`, font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>', fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', P = "application/vnd.openxmlformats-officedocument.presentationml";
  const files: Record<string, string> = {
    "[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="${P}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${P}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${P}.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    "_rels/.rels": rels([["rId1", `${REL}/officeDocument`, "ppt/presentation.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"]]),
    "ppt/presentation.xml": `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels([["rId1", `${REL}/slideMaster`, "slideMasters/slideMaster1.xml"], ["rId2", `${REL}/theme`, "theme/theme1.xml"]]),
    "ppt/slideMasters/slideMaster1.xml": `${HEAD}<p:sldMaster ${NS}><p:cSld>${BG}<p:spTree>${TREE}${holder(2, "Título", 'type="title"', [508000, 279400, 11176000, 787400], "Título")}</p:spTree></p:cSld>${CLR}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="3000" b="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([["rId1", `${REL}/slideLayout`, "../slideLayouts/slideLayout1.xml"], ["rId2", `${REL}/theme`, "../theme/theme1.xml"]]),
    "ppt/slideLayouts/slideLayout1.xml": `${HEAD}<p:sldLayout ${NS} type="titleOnly"><p:cSld name="Solo el título"><p:spTree>${TREE}${holder(2, "Título", 'type="title"', [508000, 279400, 11176000, 787400], "Título")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels([["rId1", `${REL}/slideMaster`, "../slideMasters/slideMaster1.xml"]]),
    "ppt/theme/theme1.xml": `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Neutro"><a:themeElements><a:clrScheme name="Neutro">${color("dk1", "11181E")}${color("lt1", "FFFFFF")}${color("dk2", "46525D")}${color("lt2", "E9EEF4")}${["21529B", "C98A00", "C03928", "2E8FCB", "E0605F", "46525D"].map((v, i) => color(`accent${i + 1}`, v)).join("")}${color("hlink", "21529B")}${color("folHlink", "46525D")}</a:clrScheme><a:fontScheme name="Neutro"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="Neutro"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="9525">${fill}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
    "docProps/core.xml": "",
  };
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]));
}
