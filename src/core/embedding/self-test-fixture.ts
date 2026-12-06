// The fixed set of the embedding self-test (embedding-runtime design D9): 20 sections and 10 queries
// (5 German, 5 English), each query with one expected section. It ships with the plugin, so the
// smoke test runs the same on a phone whose vault has none of these notes.
//
// Source: sections of notes of the Data Engineering Wiki (Concepts/…, CC0-1.0, the dev vault),
// shortened and lightly edited; the five German sections (ids ending in `-de`) are German
// renderings written for this fixture, CC0-1.0 as well (the wiki's sharding note is an empty
// template, so that section is written from the topic). The distractors are close neighbours of
// the targets on purpose. The texts are never logged: the log carries ids and ranks only.

export interface FixtureSection {
  readonly id: string;
  readonly language: 'en' | 'de';
  readonly text: string;
}

export interface FixtureQuery {
  readonly id: string;
  readonly language: 'en' | 'de';
  readonly query: string;
  /** The id of the section that answers the query. */
  readonly expected: string;
}

export const FIXTURE_SOURCE = 'Data Engineering Wiki (CC0-1.0), shortened; German sections are renderings written for this fixture (CC0-1.0).';

export const FIXTURE_SECTIONS: readonly FixtureSection[] = [
  // --- English targets ---------------------------------------------------------------------
  {
    id: 'cdc',
    language: 'en',
    text: "Change data capture (CDC) is a specialized incremental ingestion technique that captures changes from database transaction logs using CDC software. It tracks when records are inserted, updated and deleted along with the data itself, and optionally events like schema changes. It is widely used because of its efficiency and minimal impact on source systems. Advantages: real-time or near real-time data replication, minimal impact on source systems, and it captures all types of changes. Disadvantages: more complex to set up than full loads or delta loads, and it usually requires higher permissions to read the database transaction log. Typical uses: replicate changes into a data warehouse or data lake, replicate changes into Kafka in a microservices architecture, upgrade a database to a higher version with minimal downtime, or migrate data from one database to another. Popular tools include Debezium, Confluent, Amazon DMS, Qlik and Striim.",
  },
  {
    id: 'idempotence',
    language: 'en',
    text: 'Idempotence in the context of data engineering means that if you execute a data pipeline multiple times with the same input, the output will stay the same. An idempotent pipeline can be retried safely after a failure and rerun for a past period without creating duplicates or half-written results. Advantages: it keeps data duplicate-free, it can remove stale data, and it saves on storage and cost. Typical techniques are overwriting a partition instead of appending to it, merging on a unique key instead of inserting, and deriving output only from the input and not from the current time or earlier runs.',
  },
  {
    id: 'medallion',
    language: 'en',
    text: 'A medallion architecture is a data design pattern, coined by Databricks, used to logically organize data in a lakehouse, with the goal of incrementally improving the quality of data as it flows through various layers. It consists of three layers: bronze (raw), silver (validated) and gold (enriched). Bronze is the initial point of ingestion: data is saved without processing, for example application logs or events streamed from Kafka. In silver, tables are cleaned, filtered or transformed into a more usable format with light modifications, not aggregations. In gold, data is refined to meet specific business and analytics requirements, for example aggregated to a certain grain or enriched with external information, so that it is ready for consumption. Medallion architectures are sometimes called multi-hop architectures.',
  },
  {
    id: 'claim-check',
    language: 'en',
    text: 'The claim-check pattern is used to reduce the cost and size of large messages by first storing the data in an external storage location and then sending a reference to the data to the consumer. The producer stores the payload and saves its key, enqueues a small message that holds only the key, and the consumer reads that reference and retrieves the payload from storage. Advantages: it reduces the cost of data transfer via messaging, because storage is usually cheaper than messaging resources; it protects the message bus and the client from being overwhelmed or slowed down by large messages; and it allows asynchronous processing. Disadvantages: if the storage service fails the message is not delivered, and it needs extra storage and time. Example: a Kafka client writes the payload to S3 or Blob Storage and sends a notification message.',
  },
  {
    id: 'cap',
    language: 'en',
    text: "The CAP theorem in computer science states that it is impossible for a distributed data store to provide more than two out of the following three guarantees. Consistency: every read receives the most recent write or an error. Availability: every request receives a non-error response, without the guarantee that it contains the most recent write. Partition tolerance: the system continues to operate despite an arbitrary number of messages being dropped or delayed by the network between nodes. Because network partitions cannot be ruled out in a distributed system, the practical choice is between consistency and availability while a partition lasts. It is also known as Brewer's theorem.",
  },
  // --- German targets (renderings written for the fixture) ---------------------------------
  {
    id: 'sharding-de',
    language: 'de',
    text: 'Beim Database Sharding wird eine große Tabelle horizontal in mehrere kleinere Teile aufgeteilt, die Shards, und jeder Shard liegt auf einem eigenen Server. Ein Shard-Schlüssel, zum Beispiel die Kunden-ID, bestimmt, in welchem Shard eine Zeile gespeichert wird. So verteilen sich Daten und Last auf mehrere Maschinen, und die Datenbank kann über die Grenzen eines einzelnen Servers hinauswachsen. Nachteile: Abfragen und Joins über mehrere Shards sind aufwendiger, ungleich verteilte Schlüssel erzeugen Hotspots auf einzelnen Servern, und das nachträgliche Neuverteilen der Daten ist teuer.',
  },
  {
    id: 'data-vault-de',
    language: 'de',
    text: 'Data Vault Modeling wurde von Dan Linstedt entwickelt und soll die flexibelste Modellierungstechnik sein: Sie passt sich leicht an Änderungen und neue Datensätze an und speichert standardmäßig die gesamte Historie. Es gibt drei Kerntypen von Tabellen. Hubs enthalten eine Liste eindeutiger Geschäftsschlüssel, Surrogatschlüssel und Metadaten zur Datenquelle. Links verbinden Hubs über die Geschäftsschlüssel. Satelliten enthalten die beschreibenden Daten zu den modellierten Entitäten sowie Start- und Enddatum, um historische Änderungen nachzuverfolgen. Vorteile: Änderungen werden standardmäßig nachvollzogen, das Modell ist sehr robust gegenüber veränderlichen Daten, und das Laden ist parallel möglich. Nachteile: Die Technik gilt als anspruchsvoll, und Abfragen sind komplexer als bei anderen Modellen.',
  },
  {
    id: 'normalization-de',
    language: 'de',
    text: 'Normalisierung bedeutet, die Daten in einer Datenbank so zu organisieren, dass Redundanz sinkt und die Datenintegrität steigt. Das macht den Entwurf einfacher und die Datenbank genauer und effizienter. Besonders wichtig ist sie für OLTP-Systeme, in denen laufend eingefügt, geändert und gelöscht wird. Die Schritte: Die Daten werden nach ihrem Zusammenhang auf Tabellen verteilt; jede Tabelle enthält nur zusammengehörige Daten; jede Spalte hat einen klaren Zweck; und wiederholte Gruppen von Informationen in Spalten oder Tabellen werden vermieden. Vorteile: weniger doppelte Daten und Nullwerte, eine kompaktere Struktur, einfachere Abfragen sowie schnelleres Suchen, Sortieren und Indizieren. Nachteil: Komplexe Abfragen können langsamer sein, weil viele Joins nötig sind.',
  },
  {
    id: 'stream-de',
    language: 'de',
    text: 'Stream-Verarbeitung bezeichnet eine Architektur, die Daten fortlaufend sammelt, verändert oder exportiert, sobald sie entstehen oder eintreffen. Statt auf einen nächtlichen Lauf zu warten, wird jedes Ereignis sofort verarbeitet. Das Verfahren wird typischerweise anstelle der Batch-Verarbeitung eingesetzt, wenn die Aktualität der Daten für den Geschäftsbedarf entscheidend ist und die Daten in Echtzeit gebraucht werden, zum Beispiel für Betrugserkennung, Überwachung oder Dashboards, die sich ständig aktualisieren.',
  },
  {
    id: 'data-contract-de',
    language: 'de',
    text: 'Ein Data Contract ist eine formale Vereinbarung zwischen Datenproduzenten und Datenkonsumenten. Er legt Struktur, Schema, Semantik, Qualitätsregeln und Service Level Agreements für die Daten fest, die zwischen Systemen ausgetauscht werden. Wie API-Verträge in der Softwareentwicklung schaffen Data Contracts eine ausdrückliche Schnittstelle und verhindern unerwartete Brüche in nachgelagerten Pipelines. Bestandteile: Schema und Datentypen, Semantik und Metadaten, Qualitätserwartungen wie Eindeutigkeit, Wertebereiche und Aktualität, Service Level Agreements zu Aktualisierungsfrequenz und Verfügbarkeit sowie Sicherheit und Governance. Vorteile: klare Verantwortung beim erzeugenden Team und Qualitätsprüfung schon bei der Erzeugung. Nachteil: organisatorischer Mehraufwand, weil Verträge versioniert und gepflegt werden müssen.',
  },
  // --- English distractors (close neighbours) ----------------------------------------------
  {
    id: 'dimensional',
    language: 'en',
    text: 'Developed by Ralph Kimball, dimensional modeling is a popular technique used to model data for analytics. At its core it organizes data into two types of datasets: fact tables and dimension tables. Facts usually consist of numerical values that can be aggregated, while dimensions hold descriptive attributes of entities. A key tradeoff is that the dimensional model denormalizes data, which increases redundancy, in order to speed up queries. Within dimensional modeling there are a few schema design patterns: the star schema (recommended in most cases), the snowflake schema and the galaxy schema. Advantages: intuitive to understand, good query performance for analytics, and it keeps track of historical changes easily.',
  },
  {
    id: 'denormalization',
    language: 'en',
    text: 'Denormalization is the process of combining data into wide tables that are optimized for read workloads. Denormalized tables are best suited for OLAP systems where you need to analyze historical data, as updates are not required and data redundancy is not an issue. Advantage: faster reads of historical and analytical data, because fewer joins are needed. Disadvantage: duplicate data. It is the opposite of normalization, which reduces redundancy in transactional systems.',
  },
  {
    id: 'batch',
    language: 'en',
    text: 'Batch processing is a term used to describe collecting, modifying or exporting multiple data records at a regular cadence, with downtime in between batches. Because large amounts of data can be processed all at once, it can be a very efficient approach and is best suited for frequent, repetitive tasks. It is the most common form of data processing and fits many businesses data needs. It was originally designed to handle non-continuous data; stream processing is typically used for continuous data. Traditional batch systems run overnight to process data accumulated during the day, so there is naturally a delta between the real world and what the data describes.',
  },
  {
    id: 'delta-load',
    language: 'en',
    text: 'A delta load, or incremental load, refers to extracting only the data that has changed since the last time the extract process ran. It is typically query-based and requires an incrementing id or timestamp column that can be used to find new records. Steps: make sure the source has a modified_at timestamp or an incremental id; on the first run do a full load; on following runs query the target for the maximum value of the column and then query the source for records with greater values. Advantages: more resource efficient, easy to implement, only read permissions needed. Disadvantages: it does not capture deleted records, it needs extra metadata on the source, and if a row changes several times between polls only the latest state is captured.',
  },
  {
    id: 'full-load',
    language: 'en',
    text: 'With a full load, the entire dataset is dumped and then completely replaced, that is deleted and loaded again, with the new, updated dataset. No additional information, such as timestamps, is required. Advantages: easy to build and maintain, because you do not manage keys and it does not matter which data is already up to date; and a simple design. Disadvantages: resource and time inefficient on larger datasets, which may not fit into the overnight window; history is lost when the source does not keep history, since all records are removed first; and it does not scale when only a handful of records changed but millions have to be loaded.',
  },
  {
    id: 'horizontal-scaling',
    language: 'en',
    text: 'A horizontally scalable system is one that can increase capacity by adding more computers to the system. Instead of buying a bigger machine, the workload is spread over many ordinary ones. Advantages: it allows parallel execution of workloads, it increases fault tolerance because one failing node does not stop the system, and it is cheaper than vertical scaling. Disadvantages: decreased consistency, and joining data between nodes is more time consuming.',
  },
  {
    id: 'pubsub',
    language: 'en',
    text: 'The Publisher-Subscriber pattern is an asynchronous messaging pattern that decouples the sending of events from one or more subscribers, the consumers of those events. Advantages: it decouples software and improves scalability, because sending is asynchronous and different parts of the system can scale independently; push-based delivery reduces latency and removes the need for polling; and it simplifies integration code between systems. Disadvantages: message ordering is not guaranteed and messages may be duplicated, so the system must be designed to be idempotent; subscribers may need to autoscale to keep up with the rate of messages. Popular tools: Apache Kafka, Redis, AWS EventBridge, Azure Event Grid and GCP Eventarc.',
  },
  {
    id: 'event-sourcing',
    language: 'en',
    text: 'The event sourcing pattern captures all changes to an application as a sequence of event objects. This creates a ledger of changes that can be used to replay events and view the application state at any point in time. Advantages: it provides an audit trail, useful for auditing and compliance; you can rebuild the state of any entity at any point in time by replaying events; and it aligns well with event-driven architectures and microservices. Disadvantages: managing the event store gets complex as events grow and schemas change; it leads to an eventually consistent system, which can introduce latency; and replaying all past events to rebuild current state can be resource intensive, which snapshotting can mitigate.',
  },
  {
    id: 'lambda',
    language: 'en',
    text: 'Lambda architecture is a data processing pattern designed to strike a balance between low latency, high throughput and fault tolerance. It combines batch processing, which creates accurate views of large data sets, with real-time stream processing, which provides views of live data. The results of both can then be merged and presented together. Advantage: it efficiently serves batch and real-time workloads. Disadvantage: the code and logic are duplicated for the batch and the real-time views, which is why simpler designs that use a single stream processing path have become popular.',
  },
  {
    id: 'data-lake',
    language: 'en',
    text: "A data lake is a flexible storage pattern that is typically used for storing massive amounts of raw data in its native format. It can hold practically any type of data: structured (tabular data), semi-structured (JSON, XML) and unstructured (videos, images, audio). Data lakes use blob storage, which is cheap and abundant, and a compute engine of the user's choice. Advantages: cheaply store large amounts of data, flexibly store any type of data, mix and match compute options for different workloads, and keep all data in one place where all stakeholders can work. Disadvantages: data governance is more challenging and relies on robust cataloging and metadata; and because storage is cheap there is a tendency to store more data regardless of its business value.",
  },
];

export const FIXTURE_QUERIES: readonly FixtureQuery[] = [
  { id: 'en-1', language: 'en', query: "How do I capture row-level changes from a database's transaction log?", expected: 'cdc' },
  { id: 'en-2', language: 'en', query: 'Why should running the same pipeline twice give the same result?', expected: 'idempotence' },
  { id: 'en-3', language: 'en', query: 'bronze, silver and gold layers in a lakehouse', expected: 'medallion' },
  { id: 'en-4', language: 'en', query: 'store a large message payload outside the queue and pass only a reference', expected: 'claim-check' },
  { id: 'en-5', language: 'en', query: 'a distributed database can only guarantee two of consistency, availability and partition tolerance', expected: 'cap' },
  { id: 'de-1', language: 'de', query: 'Wie verteile ich eine große Tabelle auf mehrere Server?', expected: 'sharding-de' },
  { id: 'de-2', language: 'de', query: 'Hubs, Links und Satelliten im Data Warehouse', expected: 'data-vault-de' },
  { id: 'de-3', language: 'de', query: 'Redundanz in Tabellen mit Normalformen vermeiden', expected: 'normalization-de' },
  { id: 'de-4', language: 'de', query: 'Ereignisse laufend verarbeiten statt in nächtlichen Batches', expected: 'stream-de' },
  { id: 'de-5', language: 'de', query: 'Vereinbarung zwischen Datenproduzent und Konsument über Schema und Qualität', expected: 'data-contract-de' },
];

const wordCount = (text: string): number => text.split(/\s+/).filter((word) => word !== '').length;

/**
 * The texts of the speed benchmark: sections joined (pairs, and more where a pair is short) until
 * a text has at least `minWords` words, so that every text reaches the 256-token cut. The words
 * are a lower bound for the tokens.
 */
export function benchmarkTexts(count = 32, minWords = 260): string[] {
  const texts: string[] = [];
  const n = FIXTURE_SECTIONS.length;
  for (let index = 0; index < count; index++) {
    let text = '';
    // The partner steps by 7 (3 for the texts after the first round of 20), so that the pairs
    // differ from text to text; 7 and 3 share no factor with 20.
    const stride = index < n ? 7 : 3;
    for (let step = 0; wordCount(text) < minWords && step < n; step++) {
      const section = FIXTURE_SECTIONS[(index + step * stride) % n];
      if (section) text = text === '' ? section.text : `${text}\n\n${section.text}`;
    }
    texts.push(text);
  }
  return texts;
}
