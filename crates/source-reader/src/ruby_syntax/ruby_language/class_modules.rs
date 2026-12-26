//! Finds the class methods that a class gets from its modules. `extend Search` adds the methods of `Search`, `extend self`
//! the module's own ones, and a module `ClassMethods` inside a concern the ones for each class that includes the concern.

use std::collections::{BTreeMap, HashMap, HashSet};

use super::RubyLanguage;
use super::constant_keys::MODULE_SEPARATOR;
use super::constant_search::{ConstantPlace, ConstantSearch};
use super::written_constants::WrittenConstant;
use crate::name_table::{FactId, NO_FACT};
use crate::ruby_syntax::ruby_reader::visibility::MODULE_FUNCTION_MACRO;
use crate::untyped_languages::facts::{AttributeTarget, Expression, FileFacts, TypeKind};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile};
use crate::untyped_languages::name_roles::ClassRoles;

/// Names the call that adds the methods of a module to a class.
const EXTEND_MACRO: &str = "extend";

/// Names the module inside a concern that gives its methods to each class that includes the concern.
const CLASS_METHODS_MODULE: &str = "ClassMethods";

/// Limits the passes over the types that include modules with modules of their own.
const MAXIMUM_ROLE_PASSES: usize = 8;

/// Holds the modules that give a class or a module its class methods.
#[derive(Clone, Debug, Default)]
pub(super) struct ClassModules {
    /// Lists the modules of each type by the type's main part.
    module_ids: HashMap<u32, Vec<u32>>,
    /// Lists each type with the constant that it extends, until the constants are resolved.
    extended_names: Vec<(u32, FactId, FactId)>,
}

/// Holds a class method that a call reaches.
#[derive(Clone, Copy, Debug)]
pub(super) struct ClassMethod {
    /// Marks the method.
    pub function_id: u32,
    /// Marks the class or the module that the call finds it in.
    pub owner_id: u32,
    /// Marks the type that declares the method: the owner itself or a module that gives the owner class methods.
    pub declaring_id: u32,
}

impl ClassModules {
    /// Adds the modules of a file's types.
    pub(super) fn add_file(&mut self, link_index: &LinkIndex<'_>, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        for attribute_fact in &file_facts.attributes {
            let AttributeTarget::Type(type_index) = attribute_fact.target else {
                continue;
            };
            let type_id = linked_file.first_type_id + type_index;
            match link_index.name_table.text(attribute_fact.class_name) {
                MODULE_FUNCTION_MACRO => self.add_module(type_id, type_id),
                EXTEND_MACRO => {
                    for module_value in file_facts.list_values(attribute_fact.argument_list) {
                        self.add_extended_module(type_id, file_facts.expression(*module_value));
                    }
                }
                _ => {}
            }
        }

        // add the module `ClassMethods` to the concern around it
        for (module_id, type_fact) in (linked_file.first_type_id..).zip(&file_facts.types) {
            let type_name = link_index.name_table.text(type_fact.name);
            let Some((outer_name, CLASS_METHODS_MODULE)) = type_name.rsplit_once(MODULE_SEPARATOR) else {
                continue;
            };

            // find the concern among the types of the same file
            let outer_name = link_index.name_table.find(outer_name).unwrap_or(NO_FACT);
            let mut file_types = (linked_file.first_type_id..).zip(&file_facts.types);
            if let Some((concern_id, _)) = file_types.find(|(_, outer_type)| outer_type.name == outer_name) {
                self.add_module(concern_id, module_id);
            }
        }
    }

    /// Adds what `extend` names: the module itself or a constant.
    fn add_extended_module(&mut self, type_id: u32, module_value: Expression) {
        match module_value {
            Expression::OwnClass(_) | Expression::OwnObject(_) => self.add_module(type_id, type_id),
            Expression::ConstantName {
                constant_name,
                namespace_name,
            } => self.extended_names.push((type_id, constant_name, namespace_name)),
            _ => {}
        }
    }

    /// Adds a module to a type.
    fn add_module(&mut self, type_id: u32, module_id: u32) {
        self.module_ids.entry(type_id).or_default().push(module_id);
    }

    /// Lists the modules of a type.
    fn list_modules(&self, type_id: u32) -> &[u32] {
        self.module_ids.get(&type_id).map(Vec::as_slice).unwrap_or_default()
    }
}

impl RubyLanguage<'_> {
    /// Finds the modules behind the names that the types extend, once the constants are known.
    pub(super) fn resolve_class_modules(&self, link_index: &LinkIndex<'_>) {
        let class_modules = std::mem::take(&mut self.ruby_declarations.borrow_mut().class_modules);
        let mut resolved_modules = ClassModules::default();

        // go through the types in their order, because two of them can stand for one class
        let mut type_modules: Vec<(u32, Vec<u32>)> = class_modules.module_ids.into_iter().collect();
        type_modules.sort_unstable_by_key(|(type_id, _)| *type_id);
        for (type_id, module_ids) in type_modules {
            for module_id in module_ids {
                resolved_modules.add_module(link_index.main_type(type_id), link_index.main_type(module_id));
            }
        }

        // search from the place of each type
        let ruby_declarations = self.ruby_declarations.borrow();
        for (type_id, constant_name, namespace_name) in class_modules.extended_names {
            let type_file = link_index
                .linked_type(type_id)
                .and_then(|linked_type| link_index.linked_file(linked_type.file_id));

            // search for the module from there
            let written_constant = WrittenConstant::new(link_index, constant_name, namespace_name);
            let found_constant = type_file.and_then(|type_file| {
                ConstantSearch::new(link_index, &ruby_declarations)
                    .find_constant(type_file.project_id, written_constant)
            });

            // leave out a constant that several projects declare
            if let Some(found_constant) = found_constant
                && let ConstantPlace::Types(module_ids) = found_constant.constant_place
                && let [module_id] = module_ids[..]
                && found_constant.missing_part.is_none()
            {
                resolved_modules.add_module(link_index.main_type(type_id), module_id);
            }
        }

        // put them back for the calls
        drop(ruby_declarations);
        self.ruby_declarations.borrow_mut().class_modules = resolved_modules;
    }

    /// Finds the class method that a call on a class reaches: one of the class, of its modules or of what it extends.
    pub(super) fn find_class_method(
        &self,
        link_index: &LinkIndex<'_>,
        type_id: u32,
        method_name: FactId,
    ) -> Option<ClassMethod> {
        let ruby_declarations = self.ruby_declarations.borrow();
        let class_method_name = ruby_declarations.class_method_names.get(&method_name).copied();
        link_index.visit_type_and_ancestors(type_id, |owner_id, linked_type| {
            let own_method = class_method_name
                .and_then(|class_method_name| link_index.find_own_method(owner_id, linked_type, class_method_name));

            // look in the modules. the methods that a module has as its own class methods stay with the module
            let is_other_module = |module_id: u32| module_id == owner_id && owner_id != type_id;
            let class_modules = ruby_declarations.class_modules.list_modules(owner_id).iter();
            let mut module_ids = class_modules.filter(|module_id| !is_other_module(**module_id));

            // keep the module beside its method
            let find_module_method = |module_id: &u32| {
                let module_method = link_index.find_method(*module_id, method_name);
                module_method.map(|function_id| (function_id, *module_id))
            };

            // take the method of the type itself first
            let own_method = own_method.map(|function_id| (function_id, owner_id));
            let (function_id, declaring_id) = own_method.or_else(|| module_ids.find_map(find_module_method))?;
            Some(ClassMethod {
                function_id,
                owner_id,
                declaring_id,
            })
        })
    }

    /// Gives each module the roles of the classes that include it, because its code runs as a part of them.
    pub(super) fn add_module_roles(&self, link_index: &mut LinkIndex<'_>) {
        let ruby_declarations = self.ruby_declarations.borrow();

        // start with the classes that have a role
        let mut waiting_types: Vec<(u32, ClassRoles)> = link_index
            .list_main_types()
            .filter(|(_, linked_type)| linked_type.kind != TypeKind::Trait)
            .map(|(type_id, linked_type)| (type_id, linked_type.roles))
            .filter(|(_, class_roles)| *class_roles != ClassRoles::default())
            .collect();

        // go on with the modules that a module includes itself
        for _ in 0..MAXIMUM_ROLE_PASSES {
            let mut module_roles: BTreeMap<u32, ClassRoles> = BTreeMap::new();
            for (type_id, class_roles) in waiting_types {
                let Some(linked_type) = link_index.linked_type(type_id) else {
                    continue;
                };

                // list the modules that the type includes
                let project_ancestors = link_index
                    .list_ancestors(linked_type)
                    .iter()
                    .filter_map(|type_ancestor| type_ancestor.to_project());

                // add the modules that give a model its class methods. they get only the role of a model
                let class_modules = ruby_declarations.class_modules.list_modules(type_id).iter();
                let is_model = class_roles.has(ClassRoles::MODEL);
                let class_modules = class_modules.filter(|_| is_model).copied();
                let included_modules = project_ancestors.map(|module_id| (module_id, class_roles));
                let given_roles = included_modules.chain(class_modules.map(|module_id| (module_id, ClassRoles::MODEL)));

                // pass the roles on to each module that lacks them
                for (module_id, given_roles) in given_roles {
                    let has_new_role = link_index.linked_type(module_id).is_some_and(|module_type| {
                        module_type.kind == TypeKind::Trait && module_type.roles.join(given_roles) != module_type.roles
                    });

                    // keep the new roles for the end of the pass
                    if has_new_role {
                        let new_roles = module_roles.entry(module_id).or_default();
                        *new_roles = new_roles.join(given_roles);
                    }
                }
            }

            // add the roles once every type of the pass is read
            for (module_id, class_roles) in &module_roles {
                link_index.add_type_roles(*module_id, *class_roles);
            }
            waiting_types = module_roles.into_iter().collect();
        }
    }

    /// Marks each module whose methods are only class methods of other types. A module that a type includes too keeps
    /// its methods for the objects.
    pub(super) fn mark_class_modules(&self, link_index: &mut LinkIndex<'_>) {
        let mut ruby_declarations = self.ruby_declarations.borrow_mut();
        let extended_modules = ruby_declarations.class_modules.module_ids.iter();
        let mut marked_modules: HashSet<u32> = extended_modules
            .flat_map(|(type_id, module_ids)| module_ids.iter().filter(move |module_id| *module_id != type_id))
            .copied()
            .collect();

        // leave out what any type includes
        for (_, linked_type) in link_index.list_main_types() {
            for type_ancestor in link_index.list_ancestors(linked_type) {
                if let Some(included_id) = type_ancestor.to_project() {
                    marked_modules.remove(&included_id);
                }
            }
        }

        // let the methods of such a module call each other as class methods
        for module_id in marked_modules {
            link_index.add_type_roles(module_id, ClassRoles::CLASS_MODULE);
            ruby_declarations.class_modules.add_module(module_id, module_id);
        }
    }
}
