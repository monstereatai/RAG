import type { TypertGatewayBinding } from '@deepseek-ai/dsh-typert-protocol';

// The standalone Typert analyzer resolves protocol markers only from the
// protocol package's own declarations. These overloads make its source-owned
// marker declarations visible while preserving the runtime exports unchanged.
declare module '@deepseek-ai/dsh-typert-protocol' {
  export interface Remote {}
  export function Remote(name: string): any;
  export interface bindTypertRemote {}
  export function bindTypertRemote<Service extends object>(
    service: Service,
    serviceKey: string,
  ): TypertGatewayBinding<Service>;
}
