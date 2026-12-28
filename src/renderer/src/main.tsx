import './assets/main.css'
import './assets/floating.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import FloatingOrb from './FloatingOrb'

const isFloating = window.location.hash === '#floating'
if (isFloating) {
  document.title = 'Doer Orb'
  document.documentElement.classList.add('floating-mode')
  document.body.classList.add('floating-mode')
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isFloating ? <FloatingOrb /> : <App />}</StrictMode>
)
