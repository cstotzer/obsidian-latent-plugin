Ein Broker wie Kafka nimmt Nachrichten in Themen entgegen. Jedes Thema ist in Partitionen geteilt, und die Reihenfolge gilt nur innerhalb einer Partition.

## Verbrauchergruppen

Mehrere Verbraucher teilen sich die Partitionen. Fällt einer aus, werden sie neu verteilt.
