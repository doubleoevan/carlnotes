# Design

## Where the rule goes

The rule goes in front of the instructions of the requests that hold a page lead, as the growth rule and the
authentication rule do. The lead's own entry in the message is no place for it. That entry is inside the block that the
prompt tells the model to treat as data.

## Which leads are judged again

`collectLeads` compares each lead's type with the list of types that the shared prompts explain. A lead of any other
type gets the rule, and the rule becomes part of that lead's id. One decision sends the rule and changes the id, so the
two can't differ. A search in the prompt text would also find a type that another rule only mentions.

An earlier version rejected real page problems only because of their type. Such a lead has no verdict under its new id,
so the next Inspection judges it again. An open session of such a lead starts from the beginning. A later change of the
rule does the same for these leads alone. Every other id stays, so no other settled lead is judged again.

A first judgment leaves out the leads of its file that have a verdict. Without that, a page lead with a new id would
show the settled leads of its file to the model again and pay for them again.

## What the verifier still checks

The finding type has to belong to the Performance kind and to its one subject. The location, the lines, the supporting
sites and the double check stay as they are.
