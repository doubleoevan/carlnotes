//! Checks the queries in loops and the reads with no limit of Doctrine entities.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT};
use crate::support::{list_checks, read_files};

/// Names the entity that the tests read.
const POST_PATH: &str = "app/Entity/Post.php";

/// Holds an entity with one lazy relation of each kind and one that always comes with it.
const POST_TEXT: &str = r"<?php
namespace App\Entity;

use App\Repository\PostRepository;
use Doctrine\Common\Collections\Collection;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity(repositoryClass: PostRepository::class)]
class Post {
    #[ORM\Id, ORM\Column]
    private ?int $id = null;
    #[ORM\ManyToOne(targetEntity: User::class)]
    private ?User $author = null;
    #[ORM\OneToMany(targetEntity: Comment::class, mappedBy: 'post')]
    private Collection $comments;
    #[ORM\ManyToMany(targetEntity: Tag::class, fetch: 'EAGER')]
    private Collection $tags;
    public function getId(): ?int { return $this->id; }
    public function getAuthor(): ?User { return $this->author; }
    public function getComments(): Collection { return $this->comments; }
    public function getTags(): Collection { return $this->tags; }
}
";

/// Holds the entity of an author.
const USER_TEXT: &str = r"<?php
namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
class User {
    #[ORM\Id, ORM\Column]
    private ?int $id = null;
    public function getId(): ?int { return $this->id; }
    public function getName(): string { return ''; }
}
";

/// Names the repository that the tests read.
const REPOSITORY_PATH: &str = "app/Repository/PostRepository.php";

/// Holds a repository whose queries load the author, limit the rows or do neither.
const REPOSITORY_TEXT: &str = r"<?php
namespace App\Repository;

use App\Entity\Post;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

class PostRepository extends ServiceEntityRepository {
    public function __construct(ManagerRegistry $registry) { parent::__construct($registry, Post::class); }
    public function findWithAuthor(): array {
        return $this->createQueryBuilder('p')->leftJoin('p.author', 'a')->addSelect('a')->setMaxResults(10)->getQuery()->getResult();
    }
    public function findSelectedFirst(): array {
        return $this->createQueryBuilder('p')->addSelect('a')->innerJoin('p.author', 'a')->setMaxResults(10)->getQuery()->getResult();
    }
    public function findJoinedOnly(): array {
        return $this->createQueryBuilder('p')->leftJoin('p.author', 'a')->setMaxResults(10)->getQuery()->getResult();
    }
    public function findDrafts(): array {
        return $this->createQueryBuilder('p')->where('p.draft = true')->getQuery()->getResult();
    }
}
";

/// Reads a page beside the entities and lists the candidates of one file.
fn list_entity_checks(page_text: &str, page_path: &str) -> Vec<String> {
    let source_files = [
        (COMPOSER_PATH, COMPOSER_TEXT),
        (POST_PATH, POST_TEXT),
        ("app/Entity/User.php", USER_TEXT),
        (REPOSITORY_PATH, REPOSITORY_TEXT),
        ("app/page.php", page_text),
    ];
    list_checks(&read_files("performance", &source_files), page_path)
}

#[test]
fn finds_the_reads_of_a_repository_with_no_limit() {
    let page_text = r"<?php
use App\Entity\Post;
use App\Repository\PostRepository;
use Doctrine\ORM\EntityManagerInterface;

function page(PostRepository $posts, EntityManagerInterface $manager) {
    $posts->findAll();
    $posts->findBy(['draft' => false]);
    $posts->findBy(['draft' => false], null, 50);
    $posts->findBy(['draft' => false], limit: 50);
    $posts->findBy(['id' => $ids]);
    $posts->findOneBy(['slug' => $slug]);
    $posts->findByStatus('open');
    $manager->getRepository(Post::class)->findAll();
    $manager->createQuery('SELECT p FROM App\Entity\Post p')->getResult();
    $manager->createQuery('SELECT p FROM App\Entity\Post p')->setMaxResults(20)->getResult();
    foreach ($manager->createQuery('SELECT p FROM App\Entity\Post p')->toIterable() as $post) { $post->getId(); }
}
";
    assert_eq!(
        list_entity_checks(page_text, "app/page.php"),
        [
            "unboundedRead:7 PHP PostRepository->findAll",
            "unboundedRead:8 PHP PostRepository->findBy",
            "unboundedRead:13 PHP PostRepository->findByStatus",
            "unboundedRead:14 PHP PostRepository->findAll",
            "unboundedRead:15 PHP EntityManagerInterface->createQuery->getResult",
        ]
    );
    assert_eq!(
        list_entity_checks(page_text, REPOSITORY_PATH),
        ["unboundedRead:20 PHP PostRepository->createQueryBuilder->where->getQuery->getResult"]
    );
}

#[test]
fn finds_a_lazy_relation_of_an_entity_in_a_loop() {
    let page_text = r"<?php
use App\Repository\PostRepository;

function page(PostRepository $posts) {
    foreach ($posts->findJoinedOnly() as $post) {
        echo $post->getAuthor()->getId();
        echo $post->getAuthor()->getName();
        echo count($post->getComments());
        foreach ($post->getTags() as $tag) { echo $tag->getName(); }
    }
    foreach ($posts->findWithAuthor() as $post) { echo $post->getAuthor()->getName(); }
    foreach ($posts->findSelectedFirst() as $post) { echo $post->getAuthor()->getName(); }
    echo $posts->find(1)->getAuthor()->getName();
}
";
    assert_eq!(
        list_entity_checks(page_text, "app/page.php"),
        [
            "loopQuery:7 PHP Post->getAuthor->getName",
            "loopQuery:8 PHP Post->getComments",
        ]
    );
}

#[test]
fn takes_no_entity_for_a_repository_that_two_entities_name() {
    let repository_text = r"<?php
namespace App\Repository;

use Doctrine\ORM\EntityRepository;

class SharedRepository extends EntityRepository {}
";
    let page_text = r"<?php
use App\Repository\SharedRepository;

function page(SharedRepository $posts) {
    foreach ($posts->findBy([], null, 50) as $post) { echo count($post->getComments()); }
}
";
    let post_text = POST_TEXT.replace("PostRepository", "SharedRepository");
    let project_files = [
        (COMPOSER_PATH, COMPOSER_TEXT),
        (POST_PATH, post_text.as_str()),
        ("app/Repository/SharedRepository.php", repository_text),
        ("app/page.php", page_text),
    ];
    assert_eq!(
        list_checks(&read_files("performance", &project_files), "app/page.php"),
        ["loopQuery:5 PHP Post->getComments"]
    );

    // add a second entity with the same repository, so nothing says which rows the repository reads
    let draft_text = post_text.replace("class Post", "class Draft");
    let draft_file = ("app/Entity/Draft.php", draft_text.as_str());
    let read_result = read_files("performance", &[project_files.as_slice(), &[draft_file]].concat());
    assert_eq!(list_checks(&read_result, "app/page.php"), Vec::<String>::new());
}

#[test]
fn finds_a_flush_for_each_row() {
    let page_text = r"<?php
use App\Entity\Post;
use App\Repository\PostRepository;
use Doctrine\ORM\EntityManagerInterface;

function page(PostRepository $posts, EntityManagerInterface $manager, array $titles) {
    foreach ($titles as $number => $title) {
        $manager->persist(new Post());
        $manager->flush();
        $posts->find($number);
    }
    foreach ($titles as $number => $title) {
        $manager->persist(new Post());
        if ($number % 100 === 0) {
            $manager->flush();
            $manager->clear();
        }
    }
    $manager->flush();
}
";
    assert_eq!(
        list_entity_checks(page_text, "app/page.php"),
        [
            "loopQuery:9 PHP EntityManagerInterface->flush",
            "loopQuery:10 PHP PostRepository->find",
        ]
    );
}

#[test]
fn follows_the_managers_and_the_connections_that_methods_return() {
    let page_text = r"<?php
use App\Entity\Post;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;
use Illuminate\Support\Facades\DB;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;

class PostPage extends AbstractController {
    public function show(ManagerRegistry $registry, EntityManagerInterface $manager, array $names) {
        $this->getDoctrine()->getRepository(Post::class)->findAll();
        $this->getDoctrine()->getManager()->getRepository(Post::class)->findAll();
        foreach ($names as $name) {
            $registry->getManager()->flush();
            $manager->getConnection()->executeStatement('update posts set name = ?', [$name]);
            DB::connection()->getPdo()->exec('update posts set seen = 1');
            $manager->getUnitOfWork()->size();
        }
    }
}
";
    assert_eq!(
        list_entity_checks(page_text, "app/page.php"),
        [
            "unboundedRead:10 PHP PostRepository->findAll",
            "unboundedRead:11 PHP PostRepository->findAll",
            "loopQuery:13 PHP EntityManagerInterface->flush",
            "loopQuery:14 PHP Connection->executeStatement",
            "loopQuery:15 PHP PDO->exec",
        ]
    );
}
