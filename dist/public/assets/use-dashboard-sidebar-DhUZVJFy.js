import{c as o,r as a}from"./index-BVCnAqPF.js";/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const h=o("PanelLeftClose",[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",key:"afitv7"}],["path",{d:"M9 3v18",key:"fh3hqa"}],["path",{d:"m16 15-3-3 3-3",key:"14y99z"}]]);/**
 * @license lucide-react v0.453.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const f=o("PanelLeftOpen",[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",key:"afitv7"}],["path",{d:"M9 3v18",key:"fh3hqa"}],["path",{d:"m14 9 3 3-3 3",key:"8010ee"}]]),l="golden-life-dashboard-sidebar:";function i(e){const[n,s]=a.useState(!1);a.useEffect(()=>{try{const t=window.localStorage.getItem(`${l}${e}`);t!==null&&s(t==="collapsed")}catch{}},[e]);const d=a.useCallback(()=>{s(t=>{const c=!t;try{window.localStorage.setItem(`${l}${e}`,c?"collapsed":"expanded")}catch{}return c})},[e]);return{collapsed:n,toggle:d}}export{f as P,h as a,i as u};
