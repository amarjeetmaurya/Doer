import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkClickAction,
  checkIrreversibleAction,
  checkShellCommand
} from '../src/main/core/safety'

describe('checkShellCommand', () => {
  it('allows safe read-only commands', () => {
    assert.equal(checkShellCommand('ls -la').needsApproval, false)
    assert.equal(checkShellCommand('uname -a').needsApproval, false)
    assert.equal(checkShellCommand('date').needsApproval, false)
    assert.equal(checkShellCommand('').needsApproval, false)
  })

  it('requires approval for risky commands and chaining', () => {
    for (const cmd of [
      'rm -rf /tmp/foo',
      'sudo pacman -Syu',
      'curl https://example.com',
      'ls && echo hi',
      'cat foo; id',
      'echo $(whoami)',
      'git push origin main'
    ]) {
      assert.equal(checkShellCommand(cmd).needsApproval, true, `Expected approval for "${cmd}"`)
    }
  })

  it('requires approval for sensitive secret paths', () => {
    for (const cmd of [
      'cat .env',
      'cat /tmp/credentials.json',
      'head ~/.ssh/id_rsa',
      'less server.pem'
    ]) {
      assert.equal(checkShellCommand(cmd).needsApproval, true, `Expected approval for "${cmd}"`)
    }
  })
})

describe('checkIrreversibleAction & checkClickAction', () => {
  it('flags irreversible labels', () => {
    for (const label of ['Send message', 'Delete chat', 'Pay now', 'Buy item', 'Submit form', 'Unsubscribe']) {
      assert.equal(checkIrreversibleAction(label).needsApproval, true, `Expected approval for "${label}"`)
    }
    assert.equal(checkIrreversibleAction('Play Aasa Kooda').needsApproval, false)
  })

  it('flags auth actions and OAuth email selection', () => {
    assert.equal(checkClickAction('Log in').needsApproval, true)
    assert.equal(checkClickAction('Sign out').title, 'Log out of account?')
    assert.equal(checkClickAction('Continue with Google').needsApproval, true)
    assert.equal(
      checkClickAction('user@example.com', 'https://accounts.google.com/o/oauth2/v2/auth').needsApproval,
      true
    )
    assert.equal(checkClickAction('user@example.com', 'https://example.com/contact').needsApproval, false)
    assert.equal(checkClickAction('Next track', 'https://open.spotify.com').needsApproval, false)
  })

  it('allows prompt send on AI chat sites while keeping approval on messaging apps and destructive actions', () => {
    assert.equal(checkClickAction('Send message', 'https://chatgpt.com/').needsApproval, false)
    assert.equal(checkClickAction('Send prompt', 'https://claude.ai/new').needsApproval, false)
    assert.equal(checkClickAction('Send message', 'https://discord.com/channels/1/2').needsApproval, true)
    assert.equal(checkClickAction('Delete chat', 'https://chatgpt.com/').needsApproval, true)
  })
})
