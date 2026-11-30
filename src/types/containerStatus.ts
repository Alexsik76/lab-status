export interface DockerContainerEntry {
  env: string
  name: string
  state: string
  status: string
  /** Compose project (Portainer stack), when the container belongs to one. */
  stack?: string
}
