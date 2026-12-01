import React from 'react'
import {createRoot} from 'react-dom/client'
import Cycle from '../src/screens/Cycle'
import {useStore} from '../src/store'
import '../src/styles.css'

// Observe the screen-to-shell contract independently of WebSocket delivery.
await useStore.getState().refreshMe()
window.readCyclePrivacy=()=>useStore.getState().cyclePrivacy?.share
window.refreshCyclePrivacy=()=>useStore.getState().refreshMe().then(()=>{})
window.privacyCalls=[]
const original=useStore.getState().setCyclePrivacy
useStore.setState({setCyclePrivacy(share){
  window.privacyCalls.push(share)
  original(share)
}})
createRoot(document.querySelector('main')).render(<Cycle/>)
