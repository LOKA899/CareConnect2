import{c as o}from"./index-CksnJwVR.js";import{t as c}from"./toDate-qOSwr3PX.js";import{l as u}from"./medical-localization-Cjr8ydt4.js";/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const _=o("ClipboardCheck",[["rect",{width:"8",height:"4",x:"8",y:"2",rx:"1",ry:"1",key:"tgr4d6"}],["path",{d:"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2",key:"116196"}],["path",{d:"m9 14 2 2 4-4",key:"df797q"}]]);/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const M=o("Power",[["path",{d:"M12 2v10",key:"mnfbl"}],["path",{d:"M18.4 6.6a9 9 0 1 1-12.77.04",key:"obofu9"}]]);/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const C=o("Receipt",[["path",{d:"M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z",key:"q3az6g"}],["path",{d:"M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8",key:"1h4pet"}],["path",{d:"M12 17.5v-11",key:"1jc1ny"}]]);/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const k=o("Settings2",[["path",{d:"M20 7h-9",key:"3s1dr2"}],["path",{d:"M14 17H5",key:"gfn3mx"}],["circle",{cx:"17",cy:"17",r:"3",key:"18b49y"}],["circle",{cx:"7",cy:"7",r:"3",key:"dfmy0x"}]]);/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const v=o("SquarePen",[["path",{d:"M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7",key:"1m0v6g"}],["path",{d:"M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z",key:"ohrbg2"}]]);function x(e,t){const a=c(e),n=c(t),r=a.getFullYear()-n.getFullYear(),i=a.getMonth()-n.getMonth();return r*12+i}function w(e){const t=c(e),a=t.getMonth();return t.setFullYear(t.getFullYear(),a+1,0),t.setHours(23,59,59,999),t}const d={physician:"medical_doctors","medical doctors & specialists":"medical_doctors",mental_health:"mental_health","mental health & behavioral professionals":"mental_health",nutrition:"nutrition","nutrition, dietetics & metabolic wellness":"nutrition",rehabilitation:"rehabilitation","physical therapy & rehabilitation":"rehabilitation",dental:"dental","dental care professionals":"dental",alternative_medicine:"alternative_medicine","alternative, holistic & integrative medicine":"alternative_medicine",nursing:"nursing","maternal, nursing & allied health support":"nursing"};function h(e){return e.trim().toLowerCase().replace(/[’']/g,"").replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"")}function l(e){return e?d[e.trim().toLowerCase()]??d[h(e)]??null:null}function S(e,t,a="—"){if(!t&&a==="—")return a;const n=!!(a&&a!=="—"),r=n?a:t||"—";if(n&&!l(a))return a;const i=l(t)??(n?l(a):null);return i?String(e(`admin.catalog_extra.provider_categories.${i}`,{defaultValue:r})):r}function m(e){return h(e||"")}function b(e,t){return t?String(e(`admin_catalog_data.groups.${m(t)}`,{defaultValue:t})):"—"}function z(e,t,a){var s;const n=(a||typeof navigator<"u"&&(document.documentElement.lang||window.localStorage.getItem("i18nextLng"))||"en").split("-")[0],r=n==="hu"?t.nameHu:n==="fa"?t.nameFa:t.nameEn;if(r!=null&&r.trim())return r.trim();const i=(s=t.name)==null?void 0:s.trim();return i?u(i,e).trim()||i:"—"}export{_ as C,M as P,C as R,v as S,k as a,z as b,b as c,x as d,w as e,S as l};
