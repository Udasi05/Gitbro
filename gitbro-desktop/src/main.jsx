import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error) {
    console.error('GitBro screen error:', error)
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="app-shell min-h-screen flex items-center justify-center p-6 text-neutral-900">
          <section role="alert" className="surface w-full max-w-lg rounded-lg p-8 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full border border-red-200 bg-red-50 text-base font-bold text-red-700">!</div>
            <h1 className="text-lg font-bold text-neutral-900">GitBro hit an unexpected screen error</h1>
            <p className="mt-2 text-sm leading-6 text-neutral-600">Reload the app to continue. If this keeps happening, close GitBro and reopen it.</p>
            <button onClick={() => window.location.reload()} className="btn-primary mt-6 px-4 py-2 text-sm">Reload GitBro</button>
          </section>
        </main>
      )
    }
    return this.props.children
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppErrorBoundary><App /></AppErrorBoundary>
  </React.StrictMode>,
)
