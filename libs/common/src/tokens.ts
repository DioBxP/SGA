/** Tokens de inyección de dependencias compartidos por todos los servicios. */
export const PG = Symbol('PG_POOL');
export const REDIS = Symbol('REDIS');
export const EVENTS = Symbol('EVENT_BUS');
export const SERVICE_NAME = Symbol('SERVICE_NAME');
