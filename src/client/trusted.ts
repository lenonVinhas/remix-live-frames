/** Name of the Trusted Types policy the client creates. Allow it in a `trusted-types` CSP directive. */
export const LIVE_FRAME_TRUSTED_TYPES_POLICY = 'remix-live-frames'

interface Policy {
  createHTML(html: string): unknown
}

// `null`: the browser has no Trusted Types, or the page does not allow this policy.
let policy: Policy | null | undefined

function getPolicy(): Policy | null {
  if (policy === undefined) {
    let factory = (globalThis as { trustedTypes?: { createPolicy(name: string, rules: Policy): Policy } })
      .trustedTypes
    try {
      policy = factory?.createPolicy(LIVE_FRAME_TRUSTED_TYPES_POLICY, { createHTML: (html) => html }) ?? null
    } catch {
      policy = null
    }
  }
  return policy
}

/** Whether the browser may require `TrustedHTML` in place of strings. */
export function hasTrustedTypes(): boolean {
  return getPolicy() !== null
}

/**
 * Parses HTML into an inert `<template>`, which runs nothing. The policy passes the text through: the
 * sanitizer, not the policy, decides what may leave the template.
 */
export function parseInto(template: HTMLTemplateElement, html: string): void {
  let trusted = getPolicy()?.createHTML(html) ?? html
  template.innerHTML = trusted as string
}
