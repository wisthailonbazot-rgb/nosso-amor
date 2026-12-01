import { Component } from 'react'

export default class ErrorBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children

    return (
      <section className="card" role="alert">
        <h2>Não foi possível abrir esta tela</h2>
        <p>Tente novamente para voltar ao que estava fazendo.</p>
        <button className="btn-primary" onClick={() => this.setState({ failed: false })}>
          Tentar de novo
        </button>
      </section>
    )
  }
}
