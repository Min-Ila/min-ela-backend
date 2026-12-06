export enum QuoteType {
  ESTIMATE = 'ESTIMATE',
  FINAL = 'FINAL',
}

export enum QuoteStatus {
  ACTIVE = 'ACTIVE',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  EXPIRED = 'EXPIRED',
  SUPERSEDED = 'SUPERSEDED',
}

export enum QuoteLineType {
  BASE = 'BASE',
  SURCHARGE = 'SURCHARGE',
  DISCOUNT = 'DISCOUNT',
  TAX = 'TAX',
  DEPOSIT = 'DEPOSIT',
}

export enum QuoteLineSource {
  RATE = 'RATE',
  CODE = 'CODE',
  MANUAL = 'MANUAL',
  TAX = 'TAX',
}
