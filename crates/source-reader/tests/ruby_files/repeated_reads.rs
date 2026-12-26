//! Checks a class variable and an instance variable with one name.

use crate::support::{list_checks, read_files};

/// Declares a member with loans, and a loan with a book.
const MODEL_FILES: [(&str, &str); 3] = [
    (
        "app/models/member.rb",
        "class Member < ActiveRecord::Base\n  has_many :loans\nend\n",
    ),
    (
        "app/models/loan.rb",
        "class Loan < ActiveRecord::Base\n  belongs_to :member\n  belongs_to :book\nend\n",
    ),
    ("app/models/book.rb", "class Book < ActiveRecord::Base\nend\n"),
];

#[test]
fn reads_a_class_variable_and_an_instance_variable_with_one_name() {
    let object_code = "\
class LoanReport
  attr_reader :newest_member

  def initialize
    @newest_member = Member.first
  end

  def print_titles
    newest_member.loans.each { |loan| puts loan.book.title }
  end
end
";
    let class_code = "\
class Archive
  mattr_reader :newest_member

  def self.prepare
    @@newest_member = Member.first
  end

  def print_titles
    newest_member.loans.each { |loan| puts loan.book.title }
  end
end
";
    let mut source_files = MODEL_FILES.to_vec();
    source_files.extend([
        ("app/models/archive.rb", class_code),
        ("app/models/loan_report.rb", object_code),
    ]);

    // find the loop in both classes
    let read_result = read_files("performance", &source_files);
    for file_path in ["app/models/archive.rb", "app/models/loan_report.rb"] {
        assert_eq!(
            list_checks(&read_result, file_path),
            ["loopQuery:9 Ruby Loan.book"],
            "{file_path}"
        );
    }
}
