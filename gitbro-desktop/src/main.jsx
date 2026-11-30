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
        <main className="app-shell min-h-screen flex items-center justify-center p-6 text-slate-800">
          <section role="alert" className="surface w-full max-w-lg rounded-2xl p-8 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">!</div>
            <h1 className="text-xl font-bold text-slate-900">GitBro hit an unexpected screen error</h1>
            <p className="mt-2 text-sm leading-6 text-slate-600">Reload the app to continue. If this keeps happening, close GitBro and reopen it.</p>
            <button onClick={() => window.location.reload()} className="action-button-primary mt-6">Reload GitBro</button>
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
