import{c as o}from"./index-MjzLLsTd.js";import{l as h}from"./medical-localization-ckYXbaJO.js";/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const y=o("ClipboardCheck",[["rect",{width:"8",height:"4",x:"8",y:"2",rx:"1",ry:"1",key:"tgr4d6"}],["path",{d:"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2",key:"116196"}],["path",{d:"m9 14 2 2 4-4",key:"df797q"}]]);/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const f=o("Power",[["path",{d:"M12 2v10",key:"mnfbl"}],["path",{d:"M18.4 6.6a9 9 0 1 1-12.77.04",key:"obofu9"}]]);/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const _=o("Receipt",[["path",{d:"M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z",key:"q3az6g"}],["path",{d:"M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8",key:"1h4pet"}],["path",{d:"M12 17.5v-11",key:"1jc1ny"}]]);/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const C=o("Settings2",[["path",{d:"M20 7h-9",key:"3s1dr2"}],["path",{d:"M14 17H5",key:"gfn3mx"}],["circle",{cx:"17",cy:"17",r:"3",key:"18b49y"}],["circle",{cx:"7",cy:"7",r:"3",key:"dfmy0x"}]]);/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const k=o("SquarePen",[["path",{d:"M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7",key:"1m0v6g"}],["path",{d:"M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z",key:"ohrbg2"}]]),s={physician:"medical_doctors","medical doctors & specialists":"medical_doctors",mental_health:"mental_health","mental health & behavioral professionals":"mental_health",nutrition:"nutrition","nutrition, dietetics & metabolic wellness":"nutrition",rehabilitation:"rehabilitation","physical therapy & rehabilitation":"rehabilitation",dental:"dental","dental care professionals":"dental",alternative_medicine:"alternative_medicine","alternative, holistic & integrative medicine":"alternative_medicine",nursing:"nursing","maternal, nursing & allied health support":"nursing"};function d(e){return e.trim().toLowerCase().replace(/[’']/g,"").replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"")}function l(e){return e?s[e.trim().toLowerCase()]??s[d(e)]??null:null}function M(e,t,a="—"){if(!t&&a==="—")return a;const i=!!(a&&a!=="—"),n=i?a:t||"—";if(i&&!l(a))return a;const r=l(t)??(i?l(a):null);return r?String(e(`admin.catalog_extra.provider_categories.${r}`,{defaultValue:n})):n}function m(e){return d(e||"")}function v(e,t){return t?String(e(`admin_catalog_data.groups.${m(t)}`,{defaultValue:t})):"—"}function x(e,t,a){var c;const i=(a||typeof navigator<"u"&&(document.documentElement.lang||window.localStorage.getItem("i18nextLng"))||"en").split("-")[0],n=i==="hu"?t.nameHu:i==="fa"?t.nameFa:t.nameEn;if(n!=null&&n.trim())return n.trim();const r=(c=t.name)==null?void 0:c.trim();return r?h(r,e).trim()||r:"—"}export{y as C,f as P,_ as R,k as S,C as a,M as b,x as c,v as l};
