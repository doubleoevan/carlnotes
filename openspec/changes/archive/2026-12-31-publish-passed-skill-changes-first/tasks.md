## 1. Publish the passed changes first

- [x] 1.1 Save the pass that a pull request's check gives, without publishing the change.
- [x] 1.2 Propose the passed and the public changes first and all changes after that.
- [x] 1.3 Keep the public changes public until main's check of the next folder ends.

## 2. Give every other change an end

- [x] 2.1 Halve the releases between the newest pass and the oldest failure until the longest range is found.
- [x] 2.2 Check an unchanged folder once more if a change had no result.
- [x] 2.3 Give such a change its one repair with the reason, or end it with the reason.

## 3. Prove it

- [x] 3.1 Play every outcome through on an isolated database and a stand-in for the public repository, also with a lost
  reply after each write.
- [x] 3.2 Run the job on a copy of production's waiting changes and count which become public, which end and why.
- [x] 3.3 Run the change's tests and static checks, check the names and review the diff.
