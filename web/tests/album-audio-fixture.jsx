import React from 'react'
import {createRoot} from 'react-dom/client'
import {installSounds} from '../src/sound'
import AdventureAlbum from '../src/components/album/AdventureAlbum'

import {definirMudo} from '../src/jogoAudio'

window.muteAlbum=definirMudo
installSounds()
createRoot(document.querySelector('main')).render(<AdventureAlbum/>)
