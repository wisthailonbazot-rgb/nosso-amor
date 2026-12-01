import React from 'react'
import {createRoot} from 'react-dom/client'
import {useStore} from '../src/store'
import AdventureAlbum from '../src/components/album/AdventureAlbum'

await useStore.getState().refreshMe()
if(location.search==='?live')useStore.getState().connect()
window.albumOnline=()=>useStore.getState().connection==='online'
createRoot(document.querySelector('main')).render(<AdventureAlbum/>)
