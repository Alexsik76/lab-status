import type { DockerContainerEntry } from '../types/containerStatus'
import { parseListResponse } from './status'
import { obj } from './validate'

export const isDockerContainerEntry = (value: unknown): value is DockerContainerEntry => {
  const v = obj(value)
  return (
    !!v &&
    typeof v.env === 'string' &&
    typeof v.name === 'string' &&
    typeof v.state === 'string' &&
    typeof v.status === 'string'
  )
}

/** Validates the payload of a `containers` event of the backend stream. */
export function parseContainerStatusResponse(body: unknown): DockerContainerEntry[] {
  return parseListResponse(body, isDockerContainerEntry, (m) => m.sources.containersUnexpected)
}
