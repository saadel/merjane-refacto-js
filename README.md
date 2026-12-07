### Consignes JS:

- Si probleme de version pnpm, utiliser `corepack enable pnpm` qui devrait automatiquement utiliser la bonne version
- Ne pas modifier les classes qui ont un commentaire: `// WARN: Should not be changed during the exercise
`
- Pour lancer les tests: `pnpm test`
  - integration only in watch mode `pnpm test:integration`
  - unit only in watch mode `pnpm test:unit`

## Architecture

```
POST /orders/:orderId/processOrder
  controllers/order.controller.ts     HTTP uniquement : validation, réponse, 404
    -> services/impl/order.service.ts  parcourt les produits, un seul "maintenant" par commande
      -> services/impl/product.service.ts  une règle par type de produit (NORMAL / SEASONAL / EXPIRABLE)
        -> repositories/*.repository.ts    accès aux données (lecture commande, mise à jour du stock)
        -> services/notifications.port.ts  notifications (port non modifiable)
```

Chaque couche ne dépend que de la suivante. Les règles métier ne connaissent ni Fastify, ni SQL.

## Tests

- `src/services/impl/product.service.spec.ts`
  - un cas par ligne dans une table `it.each` : type, stock, délai et dates attendus, -> stock final + notifications
  - un test d'équivalence rejoue toutes les combinaisons (type × stock × délai × dates) et compare le résultat
    à `legacyProcess`, la logique d'origine conservée en référence : aucune divergence tolérée
- `src/services/impl/order.service.spec.ts` : enchaînement des produits, instant unique, commande inconnue
- `src/controllers/order.controller.integration.spec.ts` : bout en bout sur une vraie base (HTTP + SQL)

## Comportements legacy conservés (à valider avec le métier)

- Un produit EXPIRABLE en rupture de stock est traité comme expiré (notification d'expiration).
- Les bornes de saison sont strictes : ni le premier ni le dernier jour de la saison ne vendent.
- Dates de saison ou d'expiration absentes : on reproduit le comportement d'origine plutôt que de deviner.
- Pas de transaction sur la commande : si un produit échoue, les précédents restent mis à jour.

Un seul changement volontaire : une commande inconnue renvoie 404 au lieu d'une erreur 500 (commit séparé).
