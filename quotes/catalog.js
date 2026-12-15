'use strict'

// The board and API use the same process choices and progress filters.
const printMethods = Object.freeze(['SLM','MJF','SLA'])
// Keep order and payment states intact, including on existing requests.
const quoteStages = [
  {label:'문의작성',states:[0,1]},
  {label:'검토완료',states:[2,3,4,6,7]},
  {label:'제조중',states:[5]},
  {label:'배송중',states:[8]},
  {label:'거래완료',states:[9]}
]
if (typeof module !== 'undefined') module.exports = {printMethods,quoteStages}
