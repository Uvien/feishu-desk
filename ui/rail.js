;(()=>{
'use strict'
function mount({modal,esc,icon,workbench,views,items,openItem,openLink,quickHandoff}){
 const $=id=>document.getElementById(id)
 const toggle=$('railToggle'),body=document.body,thin=matchMedia('(max-width:549px)')
 const finder=$('finderButton')
 const modifier=/Mac/.test(navigator.platform)?'⌘':'Ctrl'
 finder.innerHTML=icon('search',16)+'<span>查找需求、分支或单号</span><kbd>'+modifier+' K</kbd>'
 function draw(){
   const expanded=!body.classList.contains('rail-compact')||body.classList.contains('rail-peek')
   const label=expanded?'收起导航':'展开导航'
   toggle.innerHTML=icon('panel',17)+'<span>'+label+'</span>'
   toggle.title=label
   toggle.setAttribute('aria-label',label)
   toggle.setAttribute('aria-expanded',String(expanded))
   $('railMask').hidden=!body.classList.contains('rail-peek')
 }
 // 小窗展开时浮在内容上方，避免把工作项正文压缩成窄条。
 function adapt(){
  body.classList.remove('rail-peek')
  body.classList.toggle('rail-compact',thin.matches)
  draw()
 }
 function dismiss(){
  body.classList.remove('rail-peek')
  draw()
 }
 toggle.onclick=()=>{
  body.classList.toggle(thin.matches?'rail-peek':'rail-compact')
  draw()
 }
 $('railMask').onclick=dismiss
 $('rail').addEventListener('click',e=>{
   if(e.target.closest('[data-wb],[data-view-act]'))dismiss()
 })
 const openFinder=()=>{
   dismiss()
   window.DeskFinder.open({modal,esc,icon,items:items(),records:workbench.records(),views:views.list(),
    navigate:workbench.navigate,openItem,openLink,quickHandoff,openView:views.select,openRecord:workbench.showRecord})
 }
 finder.onclick=openFinder
 document.addEventListener('keydown',e=>{
   if($('drawer').open||e.isComposing)return
   if(e.key==='Escape'&&body.classList.contains('rail-peek')){
     e.preventDefault();e.stopPropagation();dismiss();toggle.focus();return
   }
   if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){
    e.preventDefault();openFinder()
   }
 },true)
 thin.addEventListener('change',adapt)
 adapt()
}
window.DeskRail={mount}
})()
