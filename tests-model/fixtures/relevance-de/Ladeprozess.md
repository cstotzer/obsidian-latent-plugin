# Ablauf

Daten werden aus den Quellsystemen gelesen, umgeformt und in das Zielsystem geschrieben. Beim ETL-Verfahren wird vor dem Laden transformiert, beim ELT-Verfahren erst danach im Zielsystem.

# Vollladung und Delta

Eine Vollladung überträgt jedes Mal alle Zeilen. Eine Delta-Ladung überträgt nur, was sich seit dem letzten Lauf geändert hat.
